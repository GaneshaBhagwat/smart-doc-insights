from sentence_transformers import SentenceTransformer
import chromadb

model = SentenceTransformer("all-MiniLM-L6-v2")

client = chromadb.PersistentClient(path="chroma_db")
collection = client.get_collection("docs")

question = "How is the project report evaluated and what are the marks?"

q_embedding = model.encode([question]).tolist()

results = collection.query(query_embeddings=q_embedding, n_results=3)

for i in range(3):
    page = results["metadatas"][0][i]["page"]
    text = results["documents"][0][i]
    print(f"\n---- Result {i+1} (Page {page}) ----")
    print(text)