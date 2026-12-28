from pypdf import PdfReader

reader = PdfReader("data/sample.pdf")
print("Total pages:", len(reader.pages))

first_page = reader.pages[0].extract_text()
print("---- Page 1 ----")
print(first_page[:500])