# Smart Doc Insights

A local, privacy-friendly PDF question-answering workspace built with **Angular 22**, **FastAPI**, **ChromaDB**, **Sentence Transformers**, and **Ollama (`llama3.2:3b`)**. Upload text-based or scanned PDFs, extract and index their contents into a local vector store, and ask grounded questions with clickable source citations and an interactive Evidence Panel.

---

## Features

- **PDF Upload with Automatic OCR Fallback:** Drag-and-drop or browse to upload PDFs with real `HttpClient` upload progress and retry on failure. Text is extracted with `pypdf`, and pages with fewer than 20 characters automatically fall back to full-page rendering (`pypdfium2` at `3.0x` scale) and OCR (`rapidocr-onnxruntime`) with row-preserving line grouping.
- **Grounded AI Assistant:** Ask questions across all indexed PDFs or filter to a specific document. Answers are generated locally by Ollama (`llama3.2:3b`, `temperature: 0`) with reading-order chunk sorting and strict grounding rules.
- **Source Chips & Evidence Panel:** Every AI answer displays numbered source chips below the response mapped to the backend `sources` array. Clicking a chip highlights and scrolls to its matching excerpt (filename, page, text) in the Evidence Panel.
- **Smart Local Replies:** Short greetings/acknowledgements (`hi`, `ok`, `thanks`, `yes`, `no`, `bye`, etc.) and page-count questions for a selected document are answered locally without calling `/ask`.
- **Dashboard:** Shows live document count, total indexed pages, recent documents with quick **Ask AI** launch, chat session/message counts, and real-time backend/Ollama status (with error and **Retry** states).
- **My Documents:** Lists ChromaDB-indexed PDFs with search, **View Details** modal (metadata + text preview), **Open in AI Assistant**, and confirmation-gated **Delete Document** (removes both ChromaDB chunks and the PDF file in `backend/data/`).
- **Chat History:** Persists conversations in browser `localStorage` (`smart_doc_insights_chat_history`) with search, full timestamps, **Reopen** (restores conversation and selected document), single **Delete**, and **Clear All** with confirmation.
- **Settings:** Displays live FastAPI and Ollama connectivity (`GET /health`), read-only model/chunk/OCR/upload configuration, local chat history stats, and confirmation-gated **Clear All Chat History**.
- **Research Desk UI:** Dark navy (`#0a1020`) and teal (`#5eead4`) theme with sticky top navigation, mobile drawer menu, drifting dot-grid background, and `prefers-reduced-motion` support.

---

## Tech Stack

| Layer | Technologies |
|---|---|
| **Frontend** | Angular 22 (standalone components, signals, `HttpClient`, Router), TypeScript, CSS, Vitest |
| **Backend** | Python, FastAPI, Uvicorn, Pydantic |
| **PDF & OCR** | `pypdf`, `pypdfium2`, `rapidocr-onnxruntime`, `numpy`, `Pillow` |
| **Embeddings & Vector DB** | `sentence-transformers` (`all-MiniLM-L6-v2`), ChromaDB (persistent local store) |
| **Local LLM** | Ollama (`llama3.2:3b` via `http://localhost:11434/api/generate`) |

---

## Architecture

```mermaid
flowchart LR
    U[User Browser] --> FE["Angular 22 Frontend (localhost:4200)"]
    FE -->|POST /upload| BE["FastAPI Backend (127.0.0.1:8000)"]
    FE -->|POST /ask| BE
    FE -->|GET/DELETE /documents| BE
    FE -->|GET /health| BE

    BE --> PDF["pypdf + RapidOCR Fallback"]
    PDF --> CHUNK["Chunking (800 chars, 150 overlap)"]
    CHUNK --> EMB["Sentence Transformers (all-MiniLM-L6-v2)"]
    EMB --> DB[("ChromaDB (backend/chroma_db)")]
    BE --> FILES[("Local PDFs (backend/data)")]
    BE -->|POST /api/generate & GET /api/tags| OLLAMA["Ollama (llama3.2:3b)"]
    FE --- LS[("localStorage: Chat History")]
```

---

## Folder Structure

```text
smart-doc-insights/
├── .gitignore
├── README.md
├── backend/
│   ├── main.py              # FastAPI app (/upload, /ask, /documents, /health)
│   ├── requirements.txt     # Python dependencies for backend
│   ├── step1_read_pdf.py    # Learning script: read single page with pypdf
│   ├── step2_all_text.py    # Learning script: extract character counts per page
│   ├── step3_chunks.py      # Learning script: split text into overlapping chunks
│   ├── step4_store.py       # Learning script: embed and store chunks in ChromaDB
│   ├── step5_search.py      # Learning script: semantic search test
│   └── step6_answer.py      # Learning script: send retrieved context to Ollama
└── frontend/
    ├── angular.json
    ├── package.json
    └── src/
        ├── styles.css       # Global Research Desk theme & shared utilities
        └── app/
            ├── core/config/api.config.ts
            ├── layout/sidebar/        # Top navigation bar & mobile drawer
            ├── services/              # ask, upload, documents, chat-history, document-context, settings
            └── pages/                 # dashboard, upload, assistant, documents, history, settings
```

*(Runtime folders `backend/data/`, `backend/chroma_db/`, `backend/venv/`, and `frontend/node_modules/` are excluded by `.gitignore`.)*

---

## Setup Instructions

### 1. Prerequisites
- **Node.js** (with npm) and **Angular CLI**
- **Python 3.10+**
- **Ollama** installed locally

### 2. Ollama Setup
Pull and run the configured model (`llama3.2:3b`):
```powershell
ollama pull llama3.2:3b
ollama serve
```

### 3. Backend Setup
```powershell
cd backend
python -m venv venv
.\venv\Scripts\activate
pip install -r requirements.txt
copy .env.example .env
# Edit backend/.env and set a strong JWT_SECRET_KEY
uvicorn main:app --reload
```
The API will be available at `http://127.0.0.1:8000` (Swagger docs at `http://127.0.0.1:8000/docs`).

Environment variables in `backend/.env`:
- `JWT_SECRET_KEY` (required — backend stops on startup if missing)
- `JWT_EXPIRE_MINUTES` (default `60`)
- `ALLOW_REGISTRATION` (`true` or `false` to open/close sign-ups)

### 3b. Optional: Assigning Existing Pre-Auth Documents to Your Account
After registering your account in the app, you can safely preview and migrate existing PDFs and ChromaDB chunks (legacy chunks without `source` metadata are skipped by default):
```powershell
cd backend
python assign_existing_data.py --email you@example.com --dry-run
python assign_existing_data.py --email you@example.com
```

### 4. Frontend Setup
In a separate terminal:
```powershell
cd frontend
npm install
ng serve
```
Open **`http://localhost:4200`** in your browser *(matches the backend CORS allowlist)*.

The frontend uses `frontend/public/app-config.js` for its local API URL. Docker deployment replaces this file at container startup so the browser calls the same-origin `/api` proxy. Backend CORS origins, Ollama URL, Ollama request timeout, and upload size can be configured with environment variables; see `backend/.env.example` for local backend settings and [`DEPLOY.md`](DEPLOY.md) for production setup.

Production Docker Compose defaults `ALLOW_REGISTRATION=false`. Create the first account by temporarily setting it to `true`, restarting the API, registering through the site, then setting it back to `false` and restarting the API.

The frontend uses `frontend/public/app-config.js` for its local API URL. Docker deployment replaces this file at container startup so the browser calls the same-origin `/api` proxy. Backend CORS origins, Ollama URL, Ollama request timeout, and upload size can be configured with environment variables; see `backend/.env.example` for local backend settings and [`DEPLOY.md`](DEPLOY.md) for production setup.

Production Docker Compose defaults `ALLOW_REGISTRATION=false`. Create the first account by temporarily setting it to `true`, restarting the API, registering through the site, then setting it back to `false` and restarting the API.

### 5. Running Frontend Tests & Build
```powershell
cd frontend
npm run build
npx ng test --watch=false
```

---

## Screenshots

Add screenshots of the running app here before publishing:

| Page | Screenshot |
|---|---|
| Dashboard | `docs/screenshots/dashboard.png` |
| AI Assistant & Evidence Panel | `docs/screenshots/assistant.png` |
| My Documents | `docs/screenshots/documents.png` |
| Upload PDF | `docs/screenshots/upload.png` |
| Chat History | `docs/screenshots/history.png` |
| Settings | `docs/screenshots/settings.png` |
