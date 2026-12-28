import os
import sqlite3
import time
from datetime import datetime, timedelta, timezone

import bcrypt
import jwt
from dotenv import load_dotenv
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

load_dotenv(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env"))

JWT_ALGORITHM = "HS256"
USERS_DB_PATH = os.environ.get(
    "USERS_DB_PATH",
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "users.db"),
)
MAX_FAILED_ATTEMPTS = 5
LOCKOUT_WINDOW_SECONDS = 15 * 60

bearer_scheme = HTTPBearer(auto_error=False)


def get_jwt_secret() -> str:
    secret = os.environ.get("JWT_SECRET_KEY", "").strip()
    if not secret:
        raise RuntimeError(
            "Missing JWT_SECRET_KEY environment variable. "
            "Create backend/.env (see backend/.env.example) and set a strong JWT_SECRET_KEY."
        )
    return secret


def get_jwt_expire_minutes() -> int:
    raw = os.environ.get("JWT_EXPIRE_MINUTES", "60").strip()
    try:
        minutes = int(raw)
        return minutes if minutes > 0 else 60
    except ValueError:
        return 60


def is_registration_allowed() -> bool:
    raw = os.environ.get("ALLOW_REGISTRATION", "true").strip().lower()
    return raw in {"1", "true", "yes", "on"}


def _get_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(USERS_DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


def init_auth_db() -> None:
    os.makedirs(os.path.dirname(os.path.abspath(USERS_DB_PATH)), exist_ok=True)
    with _get_conn() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                email TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS login_attempts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                email TEXT NOT NULL,
                ip TEXT NOT NULL,
                attempted_at INTEGER NOT NULL
            )
            """
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_login_attempts_key ON login_attempts(email, ip, attempted_at)"
        )
        conn.commit()


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode("utf-8"), password_hash.encode("utf-8"))
    except Exception:
        return False


def create_access_token(user_id: int, email: str) -> str:
    secret = get_jwt_secret()
    now = datetime.now(timezone.utc)
    exp = now + timedelta(minutes=get_jwt_expire_minutes())
    payload = {
        "sub": str(user_id),
        "email": email,
        "iat": int(now.timestamp()),
        "exp": int(exp.timestamp()),
    }
    return jwt.encode(payload, secret, algorithm=JWT_ALGORITHM)


def decode_access_token(token: str) -> dict:
    secret = get_jwt_secret()
    try:
        return jwt.decode(token, secret, algorithms=[JWT_ALGORITHM])
    except jwt.ExpiredSignatureError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session expired. Please log in again.",
        )
    except jwt.InvalidTokenError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication token.",
        )


def create_user(name: str, email: str, password: str) -> dict:
    clean_name = name.strip()
    clean_email = email.strip().lower()
    if len(clean_name) < 2:
        raise HTTPException(status_code=400, detail="Name must be at least 2 characters.")
    if "@" not in clean_email or "." not in clean_email.split("@")[-1]:
        raise HTTPException(status_code=400, detail="Please enter a valid email address.")
    if len(password) < 8:
        raise HTTPException(status_code=400, detail="Password must be at least 8 characters.")

    pw_hash = hash_password(password)
    created_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    try:
        with _get_conn() as conn:
            cursor = conn.execute(
                "INSERT INTO users (name, email, password_hash, created_at) VALUES (?, ?, ?, ?)",
                (clean_name, clean_email, pw_hash, created_at),
            )
            conn.commit()
            user_id = cursor.lastrowid
    except sqlite3.IntegrityError:
        raise HTTPException(
            status_code=409,
            detail="An account with this email already exists.",
        )

    return {
        "id": user_id,
        "name": clean_name,
        "email": clean_email,
        "created_at": created_at,
    }


def get_user_by_email(email: str) -> dict | None:
    clean_email = email.strip().lower()
    with _get_conn() as conn:
        row = conn.execute(
            "SELECT id, name, email, password_hash, created_at FROM users WHERE email = ?",
            (clean_email,),
        ).fetchone()
    return dict(row) if row else None


def get_user_by_id(user_id: int) -> dict | None:
    with _get_conn() as conn:
        row = conn.execute(
            "SELECT id, name, email, created_at FROM users WHERE id = ?",
            (user_id,),
        ).fetchone()
    return dict(row) if row else None


def check_login_rate_limit(email: str, ip: str) -> None:
    cutoff = int(time.time()) - LOCKOUT_WINDOW_SECONDS
    clean_email = email.strip().lower()
    with _get_conn() as conn:
        conn.execute("DELETE FROM login_attempts WHERE attempted_at < ?", (cutoff,))
        row = conn.execute(
            "SELECT COUNT(*) AS cnt FROM login_attempts WHERE email = ? AND ip = ? AND attempted_at >= ?",
            (clean_email, ip, cutoff),
        ).fetchone()
        conn.commit()
    if row and int(row["cnt"]) >= MAX_FAILED_ATTEMPTS:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many failed login attempts. Please wait 15 minutes and try again.",
        )


def record_failed_login(email: str, ip: str) -> None:
    now = int(time.time())
    clean_email = email.strip().lower()
    with _get_conn() as conn:
        conn.execute(
            "INSERT INTO login_attempts (email, ip, attempted_at) VALUES (?, ?, ?)",
            (clean_email, ip, now),
        )
        conn.commit()


def clear_failed_logins(email: str, ip: str) -> None:
    clean_email = email.strip().lower()
    with _get_conn() as conn:
        conn.execute(
            "DELETE FROM login_attempts WHERE email = ? AND ip = ?",
            (clean_email, ip),
        )
        conn.commit()


def get_client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> dict:
    if not credentials or credentials.scheme.lower() != "bearer" or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required. Please log in.",
        )

    payload = decode_access_token(credentials.credentials)
    sub = payload.get("sub")
    if not sub or not str(sub).isdigit():
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication token.",
        )

    user = get_user_by_id(int(sub))
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User account not found.",
        )
    return user


def sanitize_filename(filename: str) -> str:
    """Validate and sanitize an uploaded or requested filename to block path traversal."""
    if not filename or "\x00" in filename:
        raise HTTPException(status_code=400, detail="Invalid document filename")
    cleaned = filename.strip()
    if (
        not cleaned
        or cleaned in {".", ".."}
        or "/" in cleaned
        or "\\" in cleaned
        or os.path.basename(cleaned) != cleaned
    ):
        raise HTTPException(status_code=400, detail="Invalid document filename")
    return cleaned
