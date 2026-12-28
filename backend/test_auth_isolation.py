"""Isolated tests proving per-user authentication and data isolation.

Uses temporary SQLite DB, data folder, and ChromaDB folder.
Never touches real backend/data, backend/chroma_db, or backend/users.db.
"""
import io
import os
import shutil
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient


def make_minimal_pdf(text: str) -> bytes:
    safe = text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
    stream = f"BT /F1 12 Tf 72 720 Td ({safe}) Tj ET\n".encode("latin-1")
    objs = [
        b"1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
        b"2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n",
        b"3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj\n",
        b"4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n",
        f"5 0 obj << /Length {len(stream)} >> stream\n".encode("latin-1") + stream + b"endstream endobj\n",
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for obj in objs:
        offsets.append(len(out))
        out.extend(obj)
    xref_pos = len(out)
    out.extend(f"xref\n0 {len(offsets)}\n".encode("latin-1"))
    out.extend(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        out.extend(f"{off:010d} 00000 n \n".encode("latin-1"))
    out.extend(
        f"trailer << /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode("latin-1")
    )
    return bytes(out)


class _DummyEmbedModel:
    def encode(self, texts):
        class _Arr:
            def __init__(self, vals):
                self._vals = vals

            def tolist(self):
                return self._vals

        # Deterministic tiny 4-dim vectors for fast isolated tests
        return _Arr([[float((len(t) % 7) + 1), 1.0, 0.5, 0.25] for t in texts])


class _FakeOllamaResp:
    def __init__(self, payload_bytes: bytes):
        self._payload = payload_bytes

    def read(self):
        return self._payload

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


class AuthIsolationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmpdir = tempfile.mkdtemp(prefix="sdi_auth_test_")
        os.environ["JWT_SECRET_KEY"] = "test-secret-key-for-isolated-unit-tests-only-123456"
        os.environ["JWT_EXPIRE_MINUTES"] = "60"
        os.environ["ALLOW_REGISTRATION"] = "true"
        os.environ["USERS_DB_PATH"] = os.path.join(cls.tmpdir, "users.db")
        os.environ["DATA_DIR"] = os.path.join(cls.tmpdir, "data")
        os.environ["CHROMA_DIR"] = os.path.join(cls.tmpdir, "chroma_db")

        import sys
        backend_dir = os.path.dirname(os.path.abspath(__file__))
        if backend_dir not in sys.path:
            sys.path.insert(0, backend_dir)

        with patch("sentence_transformers.SentenceTransformer", return_value=_DummyEmbedModel()):
            import main as backend_main
            cls.main = backend_main
            cls.main.embed_model = _DummyEmbedModel()
            cls.client = TestClient(cls.main.app)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmpdir, ignore_errors=True)

    def _register(self, name: str, email: str, password: str = "StrongPass123!"):
        r = self.client.post(
            "/auth/register",
            json={"name": name, "email": email, "password": password},
        )
        self.assertEqual(r.status_code, 201, r.text)
        data = r.json()
        return data["user"], {"Authorization": f"Bearer {data['access_token']}"}

    def test_01_unauthenticated_requests_rejected(self):
        self.assertEqual(self.client.get("/documents").status_code, 401)
        self.assertEqual(self.client.post("/ask", json={"question": "hi"}).status_code, 401)
        self.assertEqual(self.client.delete("/documents/test.pdf").status_code, 401)

    def test_02_user_isolation_and_same_filename(self):
        user_a, headers_a = self._register("User A", "usera@example.com")
        user_b, headers_b = self._register("User B", "userb@example.com")

        # Both users upload the exact same filename with different contents
        pdf_a = make_minimal_pdf("User A secret alpha report content.")
        pdf_b = make_minimal_pdf("User B private beta summary content.")

        up_a = self.client.post(
            "/upload",
            files={"file": ("shared.pdf", io.BytesIO(pdf_a), "application/pdf")},
            headers=headers_a,
        )
        self.assertEqual(up_a.status_code, 200, up_a.text)

        up_b = self.client.post(
            "/upload",
            files={"file": ("shared.pdf", io.BytesIO(pdf_b), "application/pdf")},
            headers=headers_b,
        )
        self.assertEqual(up_b.status_code, 200, up_b.text)

        # Verify files are stored in separate per-user folders
        path_a = os.path.join(self.tmpdir, "data", str(user_a["id"]), "shared.pdf")
        path_b = os.path.join(self.tmpdir, "data", str(user_b["id"]), "shared.pdf")
        self.assertTrue(os.path.isfile(path_a))
        self.assertTrue(os.path.isfile(path_b))
        self.assertNotEqual(os.path.getsize(path_a), 0)
        self.assertNotEqual(os.path.getsize(path_b), 0)

        # User A uploads an exclusive file
        pdf_only_a = make_minimal_pdf("User A confidential exclusive contract document.")
        up_only_a = self.client.post(
            "/upload",
            files={"file": ("only_a.pdf", io.BytesIO(pdf_only_a), "application/pdf")},
            headers=headers_a,
        )
        self.assertEqual(up_only_a.status_code, 200, up_only_a.text)

        # User B must NOT see only_a.pdf in list or details
        list_b = self.client.get("/documents", headers=headers_b).json()
        names_b = [d["filename"] for d in list_b["documents"]]
        self.assertIn("shared.pdf", names_b)
        self.assertNotIn("only_a.pdf", names_b)

        det_b = self.client.get("/documents/only_a.pdf", headers=headers_b)
        self.assertEqual(det_b.status_code, 404)

        # User B must NOT delete User A's exclusive doc
        del_b_other = self.client.delete("/documents/only_a.pdf", headers=headers_b)
        self.assertEqual(del_b_other.status_code, 404)

        # User B cannot ask about only_a.pdf (filtered)
        ask_b_filtered = self.client.post(
            "/ask",
            json={"question": "What is inside?", "source": "only_a.pdf"},
            headers=headers_b,
        )
        self.assertEqual(ask_b_filtered.status_code, 404)

        # User B asking with NO document selected receives ONLY User B's chunks
        captured = {}

        def fake_urlopen(req, timeout=180):
            captured["body"] = req.data.decode("utf-8")
            return _FakeOllamaResp(b'{"response": "ok"}')

        with patch("urllib.request.urlopen", side_effect=fake_urlopen):
            ask_b_unfiltered = self.client.post(
                "/ask",
                json={"question": "Summarize my document"},
                headers=headers_b,
            )
        self.assertEqual(ask_b_unfiltered.status_code, 200, ask_b_unfiltered.text)
        returned_sources = [s["source"] for s in ask_b_unfiltered.json()["sources"]]
        self.assertNotIn("only_a.pdf", returned_sources)
        self.assertNotIn("alpha report", captured["body"])
        self.assertIn("beta summary", captured["body"])

        # User B deleting their own shared.pdf must NOT affect User A's shared.pdf
        del_b_shared = self.client.delete("/documents/shared.pdf", headers=headers_b)
        self.assertEqual(del_b_shared.status_code, 200)
        self.assertTrue(os.path.isfile(path_a))
        self.assertFalse(os.path.isfile(path_b))

        list_a = self.client.get("/documents", headers=headers_a).json()
        names_a = [d["filename"] for d in list_a["documents"]]
        self.assertIn("shared.pdf", names_a)
        self.assertIn("only_a.pdf", names_a)

    def test_03_login_rate_limit_and_allow_registration(self):
        self._register("Rate Limit User", "ratelimit@example.com")
        for _ in range(5):
            r = self.client.post(
                "/auth/login",
                json={"email": "ratelimit@example.com", "password": "WrongPassword!"},
            )
            self.assertEqual(r.status_code, 401)
        blocked = self.client.post(
            "/auth/login",
            json={"email": "ratelimit@example.com", "password": "WrongPassword!"},
        )
        self.assertEqual(blocked.status_code, 429)

        # ALLOW_REGISTRATION=false blocks new sign-ups
        os.environ["ALLOW_REGISTRATION"] = "false"
        try:
            closed = self.client.post(
                "/auth/register",
                json={"name": "New", "email": "new@example.com", "password": "StrongPassword1!"},
            )
            self.assertEqual(closed.status_code, 403)
        finally:
            os.environ["ALLOW_REGISTRATION"] = "true"


if __name__ == "__main__":
    unittest.main()
