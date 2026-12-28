from pypdf import PdfReader

reader = PdfReader("data/sample.pdf")

total_chars = 0
for i, page in enumerate(reader.pages):
    text = page.extract_text() or ""
    total_chars += len(text)
    print(f"Page {i+1}: {len(text)} characters")

print("-----")
print("Total characters:", total_chars)