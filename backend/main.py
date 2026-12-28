import json
import logging
import os
import re
import statistics
import urllib.error
import urllib.request
from datetime import datetime

import chromadb
from fastapi import Depends, FastAPI, File, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from pypdf import PdfReader
from pypdf.errors import PdfReadError
from sentence_transformers import SentenceTransformer

from auth import (
    check_login_rate_limit,
    clear_failed_logins,
    create_access_token,
    create_user,
    get_client_ip,
    get_current_user,
    get_jwt_secret,
    get_user_by_email,
    init_auth_db,
    is_registration_allowed,
    record_failed_login,
    sanitize_filename,
    verify_password,
)

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

CHUNK_SIZE = 800
OVERLAP = 150
MIN_PAGE_TEXT_CHARS = 20
OCR_RENDER_SCALE = 3.0  # ~216 DPI for sharp OCR on scanned or vector-outlined PDFs
OLLAMA_MODEL = "llama3.2:3b"
OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://localhost:11434/api/generate").strip()
OLLAMA_TIMEOUT_SECONDS = int(os.environ.get("OLLAMA_TIMEOUT_SECONDS", "600"))
MAX_UPLOAD_SIZE_MB = int(os.environ.get("MAX_UPLOAD_SIZE_MB", "25"))
MAX_UPLOAD_SIZE_BYTES = MAX_UPLOAD_SIZE_MB * 1024 * 1024

app = FastAPI(title="Smart Doc Insights")

allowed_origins = [
    origin.strip()
    for origin in os.environ.get("ALLOWED_ORIGINS", "http://localhost:4200").split(",")
    if origin.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_methods=["*"],
    allow_headers=["*"],
)

DATA_DIR = os.environ.get("DATA_DIR", "data")
CHROMA_DIR = os.environ.get("CHROMA_DIR", "chroma_db")

os.makedirs(DATA_DIR, exist_ok=True)
get_jwt_secret()  # Fail fast with a clear error if JWT_SECRET_KEY is missing
init_auth_db()

# Load the embedding model at startup; HF_HOME keeps it in a persistent volume.
embed_model = SentenceTransformer("all-MiniLM-L6-v2")
client = chromadb.PersistentClient(path=CHROMA_DIR)
collection = client.get_or_create_collection("docs")

# Lazy-loaded OCR engine (initialized only when a PDF needs OCR)
_ocr_engine = None


class RegisterRequest(BaseModel):
    name: str
    email: str
    password: str


class LoginRequest(BaseModel):
    email: str
    password: str


class Question(BaseModel):
    question: str
    source: str | None = None


def _get_ocr_engine():
    global _ocr_engine
    if _ocr_engine is None:
        try:
            from rapidocr_onnxruntime import RapidOCR
        except ImportError as exc:
            raise RuntimeError(
                "OCR fallback requires 'pypdfium2' and 'rapidocr-onnxruntime'. "
                "Install them with: pip install pypdfium2 rapidocr-onnxruntime"
            ) from exc
        _ocr_engine = RapidOCR()
    return _ocr_engine


def _group_ocr_boxes_by_row(result) -> str:
    """Group OCR detections that share a visual row so multi-column lines stay intact."""
    entries = []
    for item in result:
        if not item or len(item) < 2:
            continue
        box, raw_text = item[0], item[1]
        text = str(raw_text).strip()
        if not text:
            continue
        ys = [pt[1] for pt in box]
        xs = [pt[0] for pt in box]
        y_mid = (min(ys) + max(ys)) / 2.0
        height = max(1.0, max(ys) - min(ys))
        x_left = min(xs)
        entries.append((y_mid, height, x_left, text))

    if not entries:
        return ""

    median_height = statistics.median(e[1] for e in entries)
    row_tolerance = max(8.0, median_height * 0.55)

    entries.sort(key=lambda e: (e[0], e[2]))
    rows: list[list[tuple[float, float, float, str]]] = []
    for entry in entries:
        if not rows:
            rows.append([entry])
            continue
        row_y_avg = sum(item[0] for item in rows[-1]) / len(rows[-1])
        if abs(entry[0] - row_y_avg) <= row_tolerance:
            rows[-1].append(entry)
        else:
            rows.append([entry])

    lines = []
    for row in rows:
        row.sort(key=lambda e: e[2])
        lines.append("   ".join(e[3] for e in row))
    return "\n".join(lines).strip()


def _normalize_ocr_text(text: str) -> str:
    """Apply conservative, general cleanups for common sans-serif OCR artifacts."""
    # Common OCR confusion for Roman numeral XII (e.g. Xll, XIl, X11, X1I)
    text = re.sub(r"\b(?:Xll|XIl|X11|X1I)\b", "XII", text)
    # Pipe separator after Roman numeral/degree labels misread as capital 'I'
    text = re.sub(
        r"\b(X|XII|XI|IX|VIII|VII|VI|V|IV|III|II|B\.?Tech|M\.?Tech|SSC|HSC)\s+I\s+(?=[A-Z0-9])",
        r"\1 | ",
        text,
    )
    # Pipe separator glued before a Title-Cased word or 4-digit year misread as 'I'
    text = re.sub(r"(?<=[a-z0-9.,])\s+I(?=[A-Z][a-z])", " | ", text)
    text = re.sub(r"(?<=[a-z0-9.,])\s+I(?=\d{4}\b)", " | ", text)
    # Percentage-to-year pipe separator misread as '/', '1', or 'I'
    text = re.sub(r"(\d+(?:\.\d+)?%)\s*[/1I|]\s*(\d{4}\b)", r"\1 | \2", text)
    return text


def _ocr_page(pdfium_doc, page_index: int) -> str:
    """Render a PDF page to an image and extract text using RapidOCR."""
    ocr_engine = _get_ocr_engine()
    page = pdfium_doc[page_index]
    bitmap = None
    try:
        bitmap = page.render(scale=OCR_RENDER_SCALE)
        pil_image = bitmap.to_pil()
        import numpy as np

        img_array = np.array(pil_image)
        result, _ = ocr_engine(img_array)
        if not result:
            return ""
        grouped_text = _group_ocr_boxes_by_row(result)
        return _normalize_ocr_text(grouped_text)
    finally:
        if bitmap is not None:
            bitmap.close()
        page.close()


def extract_pdf_pages(pdf_path: str) -> tuple[list[tuple[int, str]], list[int], int]:
    """Extract text per page with pypdf, falling back to full-page OCR when needed.

    Full-page rendering handles both scanned image PDFs and PDFs where text
    was converted to vector outlines (e.g. Microsoft: Print To PDF).
    """
    reader = PdfReader(pdf_path)
    if reader.is_encrypted:
        try:
            decrypt_result = reader.decrypt("")
        except Exception as exc:
            raise ValueError("PDF is password-protected and cannot be read") from exc
        if decrypt_result == 0:
            raise ValueError("PDF is password-protected and cannot be read")

    total_pages = len(reader.pages)
    extracted_pages: list[tuple[int, str]] = []
    ocr_pages: list[int] = []
    pdfium_doc = None

    try:
        for page_num, page in enumerate(reader.pages, start=1):
            text = (page.extract_text() or "").strip()

            if len(text) < MIN_PAGE_TEXT_CHARS:
                if pdfium_doc is None:
                    try:
                        import pypdfium2 as pdfium
                    except ImportError as exc:
                        raise RuntimeError(
                            "OCR fallback requires 'pypdfium2' and 'rapidocr-onnxruntime'. "
                            "Install them with: pip install pypdfium2 rapidocr-onnxruntime"
                        ) from exc
                    pdfium_doc = pdfium.PdfDocument(pdf_path)

                logger.info("Running OCR fallback on %s page %d", pdf_path, page_num)
                ocr_text = _ocr_page(pdfium_doc, page_num - 1)
                if len(ocr_text) > len(text):
                    text = ocr_text
                    ocr_pages.append(page_num)

            if len(text) >= MIN_PAGE_TEXT_CHARS:
                extracted_pages.append((page_num, text))
    finally:
        if pdfium_doc is not None:
            pdfium_doc.close()

    return extracted_pages, ocr_pages, total_pages


def chunk_text(text: str, chunk_size: int = CHUNK_SIZE, overlap: int = OVERLAP) -> list[str]:
    """Split text into overlapping chunks without creating tiny trailing fragments."""
    chunks: list[str] = []
    start = 0
    step = chunk_size - overlap
    while start < len(text):
        end = start + chunk_size
        chunk = text[start:end].strip()
        if chunk:
            chunks.append(chunk)
        if end >= len(text):
            break
        start += step
    return chunks


@app.get("/")
def home():
    return {"message": "Smart Doc Insights API is running"}


@app.post("/auth/register", status_code=201)
def register(body: RegisterRequest):
    if not is_registration_allowed():
        raise HTTPException(
            status_code=403,
            detail="New user registration is currently disabled.",
        )
    user = create_user(body.name, body.email, body.password)
    token = create_access_token(user["id"], user["email"])
    return {"access_token": token, "token_type": "bearer", "user": user}


@app.post("/auth/login")
def login(body: LoginRequest, request: Request):
    ip = get_client_ip(request)
    check_login_rate_limit(body.email, ip)

    user = get_user_by_email(body.email)
    if not user or not verify_password(body.password, user["password_hash"]):
        record_failed_login(body.email, ip)
        raise HTTPException(status_code=401, detail="Invalid email or password.")

    clear_failed_logins(body.email, ip)
    token = create_access_token(user["id"], user["email"])
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": {
            "id": user["id"],
            "name": user["name"],
            "email": user["email"],
            "created_at": user["created_at"],
        },
    }


@app.get("/auth/me")
def get_me(current_user: dict = Depends(get_current_user)):
    return current_user


@app.post("/auth/logout")
def logout():
    return {"message": "Logged out successfully"}


@app.get("/health")
def health():
    """Read-only health check reporting FastAPI, Ollama, and workspace config."""
    ollama_base = OLLAMA_URL.rsplit("/api/", 1)[0]
    tags_url = f"{ollama_base}/api/tags"
    ollama_status = {
        "connected": False,
        "url": ollama_base,
        "model": OLLAMA_MODEL,
        "model_available": False,
        "error": None,
    }

    try:
        req = urllib.request.Request(tags_url, method="GET")
        with urllib.request.urlopen(req, timeout=3) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        models = [m.get("name", "") for m in data.get("models", []) if isinstance(m, dict)]
        ollama_status["connected"] = True
        ollama_status["model_available"] = any(
            name == OLLAMA_MODEL or name.startswith(f"{OLLAMA_MODEL}:")
            for name in models
        )
    except urllib.error.URLError as exc:
        ollama_status["error"] = f"Ollama is unreachable ({exc.reason})"
    except TimeoutError:
        ollama_status["error"] = "Ollama connection timed out after 3s"
    except Exception as exc:
        ollama_status["error"] = f"Failed to check Ollama: {exc}"

    try:
        indexed_chunks = collection.count()
    except Exception:
        indexed_chunks = None

    return {
        "backend": "online",
        "ollama": ollama_status,
        "config": {
            "embedding_model": "all-MiniLM-L6-v2",
            "chunk_size": CHUNK_SIZE,
            "overlap": OVERLAP,
            "ocr_scale": OCR_RENDER_SCALE,
            "accepted_file_types": [".pdf"],
            "max_file_size_mb": MAX_UPLOAD_SIZE_MB,
            "indexed_chunks": indexed_chunks,
        },
    }


@app.post("/upload")
def upload(file: UploadFile = File(...), current_user: dict = Depends(get_current_user)):
    if not file.filename or not file.filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Only PDF files are allowed")

    filename = sanitize_filename(file.filename)
    user_id = int(current_user["id"])
    _, path = _resolve_safe_document_path(user_id, filename)
    os.makedirs(os.path.dirname(path), exist_ok=True)

    try:
        written = 0
        with open(path, "wb") as f:
            while True:
                block = file.file.read(1024 * 1024)
                if not block:
                    break
                written += len(block)
                if written > MAX_UPLOAD_SIZE_BYTES:
                    raise HTTPException(
                        status_code=413,
                        detail=f"PDF exceeds the {MAX_UPLOAD_SIZE_MB} MB upload limit.",
                    )
                f.write(block)
    except HTTPException:
        if os.path.exists(path):
            os.remove(path)
        raise
    except OSError as exc:
        logger.exception("Failed to save uploaded file %s", filename)
        raise HTTPException(status_code=500, detail=f"Failed to save PDF file: {exc}")

    if os.path.getsize(path) == 0:
        raise HTTPException(status_code=400, detail="Uploaded PDF file is empty")

    # Extract text first (with OCR fallback) before touching existing ChromaDB data
    try:
        extracted_pages, ocr_pages, total_pages = extract_pdf_pages(path)
    except (PdfReadError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=f"Could not read PDF: {exc}")
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc))
    except Exception as exc:
        logger.exception("Unexpected error extracting text from %s", filename)
        raise HTTPException(status_code=500, detail=f"Error processing PDF: {exc}")

    texts, metas = [], []
    for page_num, text in extracted_pages:
        for chunk in chunk_text(text):
            texts.append(chunk)
            metas.append({"page": page_num, "source": filename, "user_id": user_id})

    if not texts:
        raise HTTPException(
            status_code=400,
            detail="No readable text found in PDF, even after OCR fallback",
        )

    try:
        embeddings = embed_model.encode(texts).tolist()
        ids = [f"{user_id}::{filename}_{i}" for i in range(len(texts))]

        # Replace existing chunks for this same user+filename only after new chunks are ready
        collection.delete(where={"$and": [{"user_id": user_id}, {"source": filename}]})
        collection.add(ids=ids, documents=texts, embeddings=embeddings, metadatas=metas)
    except Exception as exc:
        logger.exception("Failed to store embeddings for %s", filename)
        raise HTTPException(status_code=500, detail=f"Failed to store document in ChromaDB: {exc}")

    return {
        "filename": filename,
        "pages": total_pages,
        "chunks": len(texts),
        "ocr_pages": ocr_pages,
    }


def _parse_chunk_index(chunk_id: str) -> int:
    """Extract numeric trailing chunk index from IDs like '<user>::<source>_0' or 'chunk_0'."""
    if not chunk_id or "_" not in chunk_id:
        return 10**9
    suffix = chunk_id.rsplit("_", 1)[-1]
    return int(suffix) if suffix.isdigit() else 10**9


@app.post("/ask")
def ask(body: Question, current_user: dict = Depends(get_current_user)):
    question = body.question.strip()
    if not question:
        raise HTTPException(status_code=400, detail="Question cannot be empty")

    user_id = int(current_user["id"])
    source_filter = sanitize_filename(body.source) if body.source and body.source.strip() else None
    where_clause = (
        {"$and": [{"user_id": user_id}, {"source": source_filter}]}
        if source_filter
        else {"user_id": user_id}
    )

    try:
        matched = collection.get(where=where_clause, include=[])
        matched_count = len(matched.get("ids", []))
        if matched_count == 0:
            if source_filter:
                raise HTTPException(
                    status_code=404,
                    detail=f"No indexed content found for document '{source_filter}'",
                )
            raise HTTPException(status_code=400, detail="Upload a PDF first")

        n_results = min(12, matched_count)
        q_emb = embed_model.encode([question]).tolist()
        results = collection.query(
            query_embeddings=q_emb,
            n_results=n_results,
            where=where_clause,
            include=["documents", "metadatas"],
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Failed to query ChromaDB")
        raise HTTPException(status_code=500, detail=f"Failed to search documents: {exc}")

    ids = (results.get("ids") or [[]])[0]
    documents = (results.get("documents") or [[]])[0]
    metadatas = (results.get("metadatas") or [[]])[0]

    if not documents:
        raise HTTPException(status_code=404, detail="No relevant content found in uploaded documents")

    selected = []
    seen_texts = set()
    for chunk_id, doc, meta in zip(ids, documents, metadatas):
        normalized_doc = doc.strip()
        if not normalized_doc or normalized_doc in seen_texts:
            continue
        seen_texts.add(normalized_doc)

        meta = meta or {}
        # Safely read metadata so older chunks (e.g. from step4_store.py) never cause KeyError
        page = meta.get("page", "Unknown")
        source = meta.get("source", "Unknown")
        selected.append(
            {
                "id": chunk_id,
                "source": source,
                "page": page,
                "text": doc,
                "chunk_index": _parse_chunk_index(chunk_id),
            }
        )
        if len(selected) >= 4:
            break

    # Sort selected chunks into reading order using source, page number, and chunk index
    selected.sort(
        key=lambda item: (
            str(item["source"]),
            item["page"] if isinstance(item["page"], int) else 10**9,
            item["chunk_index"],
        )
    )

    context = ""
    sources = []
    for item in selected:
        context += f"[Source: {item['source']} | Page {item['page']}]\n{item['text']}\n\n"
        sources.append({"page": item["page"], "source": item["source"], "text": item["text"]})

    source_pages = sorted({s["page"] for s in sources if isinstance(s["page"], int)})

    prompt = f"""You are a precise document question-answering assistant.
Carefully read ALL context chunks below before answering. Do not stop at the first matching chunk.
Rules:
1. Answer using ONLY facts explicitly present in the context below.
2. Combine relevant details from every chunk (for example, list every education entry, skill, project, or certification found across all chunks).
3. Keep each row or bullet's label, institution, score/CGPA, and year strictly paired with that same line; never mix values from adjacent lines.
4. Recognize standard academic shorthand when interpreting labels (for example, X = 10th / SSC, XII = 12th / HSC / Junior College).
5. Recognize standard document phrasing for a person's role even without an explicit label like "Student Name:" (for example, a person named after "Received with thanks ... from", "Submitted by", "Issued to", or associated with PRN, course, applicant, or recipient fields). Never guess a person's identity from unrelated text.
6. When a question asks for a specific identifier, number, code, date, or amount, prioritize the exact value explicitly associated with that field label. Do NOT confuse related but distinct fields (such as Receipt No. vs. PRN, Application No. vs. Roll No., or Invoice No. vs. Customer ID). If that exact identifier/number/code/date/amount field is not present, state that it was not found instead of substituting another field. (For questions about a person's name or role, always apply Rule 5.)
7. Do NOT invent, assume, or add information that is not in the context.
8. Do NOT claim something is missing unless you have checked every single chunk below.
9. If the answer truly is not in the context, say "I could not find this in the document."
10. When mentioning page references, use ONLY the exact Source and Page labels shown in brackets.

Context:
{context}

Question: {question}

Answer:"""

    payload = json.dumps(
        {
            "model": OLLAMA_MODEL,
            "prompt": prompt,
            "stream": False,
            "options": {"temperature": 0},
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        OLLAMA_URL,
        data=payload,
        headers={"Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=OLLAMA_TIMEOUT_SECONDS) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        error_body = exc.read().decode("utf-8", errors="ignore")
        try:
            error_detail = json.loads(error_body).get("error", error_body)
        except json.JSONDecodeError:
            error_detail = error_body or str(exc.reason)
        logger.error("Ollama HTTP error %s: %s", exc.code, error_detail)
        raise HTTPException(
            status_code=502,
            detail=f"Ollama error ({exc.code}): {error_detail}",
        )
    except urllib.error.URLError as exc:
        logger.error("Ollama connection failed: %s", exc)
        raise HTTPException(
            status_code=503,
            detail=f"Ollama is not running or cannot be reached at {OLLAMA_URL}",
        )
    except TimeoutError:
        raise HTTPException(
            status_code=504,
            detail="Ollama timed out while generating the answer",
        )
    except json.JSONDecodeError:
        raise HTTPException(
            status_code=502,
            detail="Received invalid JSON response from Ollama",
        )

    answer = data.get("response")
    if answer is None:
        raise HTTPException(
            status_code=502,
            detail="Ollama response did not contain an answer",
        )

    return {"answer": answer.strip(), "source_pages": source_pages, "sources": sources}


def _resolve_safe_document_path(user_id: int, filename: str) -> tuple[str, str]:
    """Validate a document filename and prevent path traversal outside DATA_DIR/<user_id>."""
    safe_name = sanitize_filename(filename)
    user_dir = os.path.realpath(os.path.join(DATA_DIR, str(user_id)))
    target_path = os.path.realpath(os.path.join(user_dir, safe_name))
    if os.path.commonpath([user_dir, target_path]) != user_dir or target_path == user_dir:
        raise HTTPException(status_code=400, detail="Invalid document path")

    return safe_name, target_path


def _build_document_record(user_id: int, filename: str, chunk_count: int, indexed_pages: list[int]) -> dict:
    """Build a document summary using real ChromaDB metadata and disk file stats if present."""
    _, file_path = _resolve_safe_document_path(user_id, filename)
    pages = None
    file_size = None
    last_modified = None
    status = "Indexed"

    if os.path.isfile(file_path):
        try:
            stat = os.stat(file_path)
            file_size = stat.st_size
            last_modified = datetime.fromtimestamp(stat.st_mtime).isoformat(timespec="seconds")
        except OSError:
            logger.warning("Could not stat document file %s", filename)

        if filename.lower().endswith(".pdf"):
            try:
                pages = len(PdfReader(file_path).pages)
            except Exception:
                logger.warning("Could not read PDF page count for %s", filename)
    else:
        status = "Indexed (file missing)"

    return {
        "filename": filename,
        "file_type": "PDF" if filename.lower().endswith(".pdf") else "File",
        "pages": pages,
        "indexed_pages": sorted(indexed_pages),
        "chunks": chunk_count,
        "file_size": file_size,
        "last_modified": last_modified,
        "status": status,
    }


@app.get("/documents")
def list_documents(current_user: dict = Depends(get_current_user)):
    """List documents indexed in ChromaDB belonging to the authenticated user."""
    user_id = int(current_user["id"])
    try:
        all_data = collection.get(where={"user_id": user_id}, include=["metadatas"])
    except Exception as exc:
        logger.exception("Failed to list documents from ChromaDB")
        raise HTTPException(status_code=500, detail=f"Failed to list documents: {exc}")

    grouped: dict[str, dict] = {}
    for meta in all_data.get("metadatas") or []:
        if not meta:
            continue
        source = meta.get("source")
        if not isinstance(source, str) or not source.strip():
            continue
        entry = grouped.setdefault(source, {"chunks": 0, "pages": set()})
        entry["chunks"] += 1
        page = meta.get("page")
        if isinstance(page, int):
            entry["pages"].add(page)

    documents = []
    for filename in sorted(grouped.keys(), key=str.lower):
        info = grouped[filename]
        documents.append(
            _build_document_record(user_id, filename, info["chunks"], list(info["pages"]))
        )

    total_pages = sum(doc["pages"] for doc in documents if isinstance(doc["pages"], int))
    return {
        "documents": documents,
        "total_documents": len(documents),
        "total_pages": total_pages,
    }


@app.get("/documents/{filename:path}")
def get_document_details(filename: str, current_user: dict = Depends(get_current_user)):
    """Return metadata and a short text preview for one document owned by the user."""
    user_id = int(current_user["id"])
    safe_name, _ = _resolve_safe_document_path(user_id, filename)
    where_clause = {"$and": [{"user_id": user_id}, {"source": safe_name}]}
    try:
        data = collection.get(where=where_clause, include=["documents", "metadatas"])
    except Exception as exc:
        logger.exception("Failed to fetch document details for %s", safe_name)
        raise HTTPException(status_code=500, detail=f"Failed to fetch document details: {exc}")

    ids = data.get("ids") or []
    docs = data.get("documents") or []
    metas = data.get("metadatas") or []
    if not ids:
        raise HTTPException(status_code=404, detail=f"Document '{safe_name}' not found")

    indexed_pages = sorted(
        {m.get("page") for m in metas if isinstance((m or {}).get("page"), int)}
    )
    record = _build_document_record(user_id, safe_name, len(ids), indexed_pages)

    ordered = sorted(
        zip(ids, docs, metas),
        key=lambda item: (
            item[2].get("page") if isinstance((item[2] or {}).get("page"), int) else 10**9,
            _parse_chunk_index(item[0]),
        ),
    )
    first_text = (ordered[0][1] or "").strip() if ordered else ""
    record["preview"] = first_text[:450]
    return record


@app.delete("/documents/{filename:path}")
def delete_document(filename: str, current_user: dict = Depends(get_current_user)):
    """Delete one document's ChromaDB chunks and its PDF file owned by the user."""
    user_id = int(current_user["id"])
    safe_name, target_path = _resolve_safe_document_path(user_id, filename)
    where_clause = {"$and": [{"user_id": user_id}, {"source": safe_name}]}
    try:
        existing = collection.get(where=where_clause, include=[])
    except Exception as exc:
        logger.exception("Failed to check document %s before deletion", safe_name)
        raise HTTPException(status_code=500, detail=f"Failed to inspect document: {exc}")

    existing_ids = existing.get("ids") or []
    if not existing_ids:
        raise HTTPException(status_code=404, detail=f"Document '{safe_name}' not found")

    try:
        collection.delete(where=where_clause)
    except Exception as exc:
        logger.exception("Failed to delete ChromaDB chunks for %s", safe_name)
        raise HTTPException(status_code=500, detail=f"Failed to delete document index: {exc}")

    file_deleted = False
    if os.path.isfile(target_path):
        try:
            os.remove(target_path)
            file_deleted = True
        except OSError as exc:
            logger.exception("Deleted chunks for %s, but failed to remove file", safe_name)
            raise HTTPException(
                status_code=500,
                detail=f"Removed indexed chunks, but failed to delete file '{safe_name}': {exc}",
            )

    return {
        "filename": safe_name,
        "deleted_chunks": len(existing_ids),
        "file_deleted": file_deleted,
    }
