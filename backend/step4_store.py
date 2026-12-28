import os

from pypdf import PdfReader
from sentence_transformers import SentenceTransformer
import chromadb

PDF_PATH = "data/sample.pdf"
SOURCE_NAME = os.path.basename(PDF_PATH)
CHUNK_SIZE = 800
OVERLAP = 150

# 1. PDF vacha ani chunks bana
reader = PdfReader(PDF_PATH)
chunks = []
for page_num, page in enumerate(reader.pages, start=1):
    text = (page.extract_text() or "").strip()
    if len(text) < 100:
        continue
    start = 0
    while start < len(text):
        end = start + CHUNK_SIZE
        chunk = text[start:end].strip()
        if chunk:
            chunks.append({"text": chunk, "page": page_num})
        if end >= len(text):
            break
        start += CHUNK_SIZE - OVERLAP

print("Total chunks:", len(chunks))

# 2. Embedding model load kara (pahilyanda download hoil, ~90 MB)
print("Loading embedding model...")
model = SentenceTransformer("all-MiniLM-L6-v2")

# 3. Chunks cha embeddings bana
texts = [c["text"] for c in chunks]
embeddings = model.encode(texts).tolist()

# 4. ChromaDB madhe save kara
client = chromadb.PersistentClient(path="chroma_db")
try:
    client.delete_collection("docs")   # junya data ne gondhal nako
except Exception:
    pass
collection = client.create_collection("docs")

collection.add(
    ids=[f"chunk_{i}" for i in range(len(chunks))],
    documents=texts,
    embeddings=embeddings,
    metadatas=[{"page": c["page"], "source": SOURCE_NAME} for c in chunks],
)

print("Saved to ChromaDB:", collection.count(), "chunks")