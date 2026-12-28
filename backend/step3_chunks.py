from pypdf import PdfReader

CHUNK_SIZE = 800     # ek chunk madhe kiti characters
OVERLAP = 150        # pudhchya chunk madhe maghche kiti characters repeat

reader = PdfReader("data/sample.pdf")

chunks = []
for page_num, page in enumerate(reader.pages, start=1):
    text = (page.extract_text() or "").strip()
    if not text:
        continue
    start = 0
    while start < len(text):
        end = start + CHUNK_SIZE
        chunks.append({
            "text": text[start:end],
            "page": page_num,
        })
        start += CHUNK_SIZE - OVERLAP

print("Total chunks:", len(chunks))
print("---- Chunk 1 ----")
print("Page:", chunks[0]["page"])
print(chunks[0]["text"])
print("---- Last chunk ----")
print("Page:", chunks[-1]["page"])
print(chunks[-1]["text"])