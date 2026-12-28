"""One-time, idempotent migration script to assign existing documents to one user account.

Usage (dry run first!):
    python assign_existing_data.py --email you@example.com --dry-run
    python assign_existing_data.py --email you@example.com

By default, the 25 legacy chunks without a `source` metadata key are SKIPPED.
Files and chunks are copied and verified BEFORE old copies are removed.
"""
import argparse
import os
import shutil

import chromadb

from auth import get_user_by_email, init_auth_db

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.environ.get("DATA_DIR", os.path.join(BASE_DIR, "data"))
CHROMA_DIR = os.environ.get("CHROMA_DIR", os.path.join(BASE_DIR, "chroma_db"))


def main() -> None:
    parser = argparse.ArgumentParser(description="Assign existing PDFs and ChromaDB chunks to a user.")
    parser.add_argument("--email", required=True, help="Email of the registered target user account.")
    parser.add_argument("--dry-run", action="store_true", help="Show what would be migrated without making changes.")
    parser.add_argument(
        "--include-legacy",
        action="store_true",
        help="Also migrate legacy chunks missing 'source' metadata (skipped by default).",
    )
    args = parser.parse_args()

    init_auth_db()
    user = get_user_by_email(args.email)
    if not user:
        raise SystemExit(f"Error: No user found with email '{args.email}'. Register first.")

    user_id = int(user["id"])
    user_dir = os.path.join(DATA_DIR, str(user_id))
    print(f"Target user: {user['name']} <{user['email']}> (id={user_id})")
    print(f"Mode: {'DRY RUN (no changes)' if args.dry_run else 'LIVE MIGRATION'}")

    # 1. Inspect PDFs sitting directly in DATA_DIR (not yet inside a user_<id>/ folder)
    root_pdfs = [
        name
        for name in sorted(os.listdir(DATA_DIR))
        if os.path.isfile(os.path.join(DATA_DIR, name)) and name.lower().endswith(".pdf")
    ] if os.path.isdir(DATA_DIR) else []

    print(f"\nFound {len(root_pdfs)} top-level PDF(s) in {DATA_DIR}: {root_pdfs}")
    if not args.dry_run and root_pdfs:
        os.makedirs(user_dir, exist_ok=True)

    for fname in root_pdfs:
        src = os.path.join(DATA_DIR, fname)
        dst = os.path.join(user_dir, fname)
        if args.dry_run:
            print(f"  [DRY RUN] Would copy '{src}' -> '{dst}', verify size, then remove original.")
            continue

        if os.path.isfile(dst) and os.path.getsize(dst) == os.path.getsize(src):
            print(f"  [SKIP COPY] '{dst}' already exists with matching size.")
        else:
            shutil.copy2(src, dst)
            print(f"  [COPIED] '{src}' -> '{dst}'")

        if os.path.isfile(dst) and os.path.getsize(dst) == os.path.getsize(src):
            os.remove(src)
            print(f"  [VERIFIED & REMOVED OLD] '{src}'")
        else:
            print(f"  [ERROR] Verification failed for '{dst}'; keeping original '{src}'.")

    # 2. Inspect ChromaDB chunks missing 'user_id'
    client = chromadb.PersistentClient(path=CHROMA_DIR)
    col = client.get_or_create_collection("docs")
    all_data = col.get(include=["documents", "metadatas", "embeddings"])

    to_migrate = []
    skipped_legacy = 0
    already_owned = 0
    for cid, doc, meta, emb in zip(
        all_data.get("ids") or [],
        all_data.get("documents") or [],
        all_data.get("metadatas") or [],
        all_data.get("embeddings") or [],
    ):
        meta = dict(meta or {})
        if "user_id" in meta and meta["user_id"] is not None:
            already_owned += 1
            continue
        source = meta.get("source")
        if not isinstance(source, str) or not source.strip():
            if not args.include_legacy:
                skipped_legacy += 1
                continue
            source = "legacy.pdf"
        suffix = cid.rsplit("_", 1)[-1] if "_" in cid else "0"
        new_id = f"{user_id}::{source}_{suffix}"
        meta["source"] = source
        meta["user_id"] = user_id
        to_migrate.append((cid, new_id, doc, meta, emb))

    print(
        f"\nChromaDB summary: already_owned={already_owned}, "
        f"to_migrate={len(to_migrate)}, skipped_legacy_no_source={skipped_legacy}"
    )

    if args.dry_run:
        for old_id, new_id, _, meta, _ in to_migrate[:10]:
            print(f"  [DRY RUN] Would copy chunk '{old_id}' -> '{new_id}' (source={meta['source']}), verify, then delete old.")
        if len(to_migrate) > 10:
            print(f"  ... and {len(to_migrate) - 10} more chunk(s).")
        return

    if not to_migrate:
        print("Nothing to migrate in ChromaDB.")
        return

    new_ids = [item[1] for item in to_migrate]
    new_docs = [item[2] for item in to_migrate]
    new_metas = [item[3] for item in to_migrate]
    new_embs = [item[4] for item in to_migrate]

    # Step A: upsert new copies first (safe if re-run)
    col.upsert(ids=new_ids, documents=new_docs, metadatas=new_metas, embeddings=new_embs)

    # Step B: verify every new ID exists before removing old IDs
    verify = col.get(ids=new_ids, include=[])
    found_ids = set(verify.get("ids") or [])
    missing = [nid for nid in new_ids if nid not in found_ids]
    if missing:
        raise SystemExit(
            f"ERROR: Verification failed for {len(missing)} chunk(s); old chunks were NOT removed."
        )

    # Step C: remove old unowned chunk IDs
    old_ids = [item[0] for item in to_migrate if item[0] != item[1]]
    if old_ids:
        col.delete(ids=old_ids)
    print(f"[VERIFIED] Migrated {len(new_ids)} chunk(s) to user_id={user_id} and removed {len(old_ids)} old copy/copies.")


if __name__ == "__main__":
    main()
