import json
import urllib.request
from sentence_transformers import SentenceTransformer
import chromadb

QUESTION = "How is the project report evaluated and what are the marks?"

# 1. Relevant chunks shodha
model = SentenceTransformer("all-MiniLM-L6-v2")
client = chromadb.PersistentClient(path="chroma_db")
collection = client.get_collection("docs")

q_embedding = model.encode([QUESTION]).tolist()
results = collection.query(query_embeddings=q_embedding, n_results=4)

context = ""
pages = []
for i in range(len(results["documents"][0])):
    page = results["metadatas"][0][i]["page"]
    pages.append(page)
    context += f"[Page {page}]\n{results['documents'][0][i]}\n\n"

# 2. Prompt banva
prompt = f"""Answer the question using ONLY the context below.
If the answer is not in the context, say "I could not find this in the document."

Context:
{context}

Question: {QUESTION}

Answer:"""

# 3. Ollama la pathva
payload = json.dumps({
    "model": "llama3.2:3b",
    "prompt": prompt,
    "stream": False,
}).encode("utf-8")

req = urllib.request.Request(
    "http://localhost:11434/api/generate",
    data=payload,
    headers={"Content-Type": "application/json"},
)

print("Thinking...")
with urllib.request.urlopen(req) as resp:
    answer = json.loads(resp.read())["response"]

print("\n==== ANSWER ====")
print(answer)
print("\nSources: pages", sorted(set(pages)))