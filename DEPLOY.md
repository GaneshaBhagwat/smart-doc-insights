# Ubuntu ARM64 Docker Compose deployment

This guide deploys Smart Doc Insights behind Nginx with HTTPS. FastAPI and Ollama do not publish host ports. Nginx publishes only ports 80 and 443. Port 80 remains reachable for ACME HTTP-01 validation and redirects normal traffic to HTTPS.

## Requirements

- Ubuntu Server on ARM64 (AArch64), with a current Docker Engine and Docker Compose plugin
- A DNS `A` record for the deployment hostname pointing at the server
- Inbound TCP ports 80 and 443 allowed by the host firewall and provider firewall
- Enough memory and disk for a CPU PyTorch runtime, OCR, ChromaDB, and the Ollama model; first startup downloads large model artifacts

Install Docker using the official Docker instructions for Ubuntu. Confirm the platform with `uname -m` (`aarch64`) and confirm Compose is available with `docker compose version`.

## Configure and start

From the project directory on the server:

```sh
cp .env.example .env
chmod 600 .env
```

Edit `.env` on the server. Set `DOMAIN` to the public DNS name, `LETSENCRYPT_EMAIL` to an address for certificate notices, and `JWT_SECRET_KEY` to a unique random secret (for example, generate it with `openssl rand -hex 32`). Keep `ALLOW_REGISTRATION=false` for production. Set `ALLOWED_ORIGINS` to the exact HTTPS origin, such as `https://docs.example.com`. Do not put a trailing slash in the origin. `PUBLIC_API_URL=/api` is the same-origin API prefix. Set `MAX_UPLOAD_SIZE_MB` and `OLLAMA_TIMEOUT_SECONDS` as appropriate; keep Nginx and FastAPI upload limits at the same value.

Start the stack:

```sh
docker compose up -d --build
docker compose ps
docker compose logs -f nginx api ollama ollama-init
```

Compose starts Ollama, waits for its health check, and runs the one-shot `ollama-init` service to pull `llama3.2:3b`. The model is stored in the `sdi_ollama_models` volume and is reused on later starts. Ollama has outbound network access for that download but no published host port. The API can reach it at `http://ollama:11434` over the Compose network. The API also has outbound access so Sentence Transformers can fetch its embedding model on first start; that cache persists in `sdi_sentence_models`.

On first start, Nginx creates a short-lived bootstrap certificate so HTTPS can start while the real certificate is being requested. Certbot then obtains a Let's Encrypt certificate using the HTTP-01 challenge at `/.well-known/acme-challenge/` on port 80. The entrypoint copies the issued certificate into Nginx's TLS directory and reloads Nginx. It retries issuance if DNS, firewall, or ACME checks are not ready. Renewal runs every 12 hours; successful renewals copy the new certificate and reload Nginx. Keep port 80 open for both issuance and renewal. A browser may show a certificate warning until the first issuance succeeds; check `docker compose logs -f nginx` if it remains self-signed.

Nginx serves the Angular build and uses `try_files ... /index.html`, so Angular routes continue to work when loaded directly or refreshed. Nginx proxies `/api/...` to FastAPI with a 360-second read/send timeout. FastAPI's Ollama timeout defaults to 600 seconds. Nginx replaces forwarded client IP headers with the connecting client's address; Uvicorn trusts proxy headers only inside the Compose network, which keeps per-client login rate limiting meaningful.

## First account

Registration is disabled by default in the production example. To create the initial account:

1. Set `ALLOW_REGISTRATION=true` in `.env` on the server.
2. Apply the setting with `docker compose up -d api`.
3. Register the administrator account through the website.
4. Set `ALLOW_REGISTRATION=false` and run `docker compose up -d api` again.

The account database, including login-rate-limit records, is in the `sdi_users` volume.

## Ports and service checks

Only the Nginx service has host port mappings:

| Host port | Purpose |
| --- | --- |
| 80/tcp | ACME challenge and HTTP to HTTPS redirect |
| 443/tcp | HTTPS application |

FastAPI's port 8000 and Ollama's port 11434 have no host mappings. Check service state with `docker compose ps`; logs with `docker compose logs api nginx ollama`; and the application health endpoint at `https://DOMAIN/api/health`.

## Existing data migration

Copy the existing backend data from the development machine to a protected staging directory on the server (for example `/srv/sdi-migration`). Include:

- `backend/data/` contents (uploaded PDFs)
- `backend/chroma_db/` contents (ChromaDB collection)
- `backend/users.db` and any `backend/users.db-wal` or `backend/users.db-shm` files

Stop the local backend cleanly before copying SQLite and ChromaDB. Keep the copied files private; they contain user documents and account data. Transfer them over SSH, then on the server stop the API before importing:

```sh
docker compose stop api
docker volume create sdi_uploads
docker volume create sdi_chroma
docker volume create sdi_users
docker run --rm -v sdi_uploads:/dest -v /srv/sdi-migration/data:/src:ro alpine sh -c 'cp -a /src/. /dest/'
docker run --rm -v sdi_chroma:/dest -v /srv/sdi-migration/chroma_db:/src:ro alpine sh -c 'cp -a /src/. /dest/'
docker run --rm -v sdi_users:/dest -v /srv/sdi-migration:/src:ro alpine sh -c 'cp -a /src/users.db* /dest/'
docker compose up -d api
```

If a source directory is empty or does not exist, omit that store's copy command. Keep matching user IDs, PDFs, database, and ChromaDB together; the backend's per-user isolation depends on those records retaining their relationships. The embedding model and Ollama model are downloaded into their own volumes and do not need to be migrated. Browser localStorage chat history is separate and is not included in the backend data migration.

## Backup

Back up before upgrades and on a regular schedule. Stop the stack briefly so SQLite and ChromaDB snapshots are consistent, then create an archive directory with restrictive permissions:

```sh
docker compose stop
umask 077
mkdir -p backups
for spec in 'sdi_uploads:uploads' 'sdi_chroma:chroma' 'sdi_users:users' 'sdi_sentence_models:sentence-models' 'sdi_ollama_models:ollama-models' 'sdi_letsencrypt:letsencrypt' 'sdi_nginx_tls:nginx-tls'; do
  volume=${spec%%:*}
  name=${spec#*:}
  docker run --rm -v "$volume:/data:ro" -v "$PWD/backups:/backup" alpine \
    tar czf "/backup/${name}.tar.gz" -C /data .
done
docker compose start
```

Store backup archives off the server and protect them as sensitive data. Uploads, ChromaDB, and users contain private documents and account information. Ollama and Sentence Transformer cache backups are optional if re-downloading is acceptable; keeping them in the loop makes a full restore self-contained. Let's Encrypt state and the installed Nginx TLS copy are included so renewal state and the active certificate can be restored together.

## Restore

Stop the stack, recreate the named volumes if needed, and extract the corresponding archives. Example for the required application data:

```sh
docker compose stop
for spec in 'sdi_uploads:uploads' 'sdi_chroma:chroma' 'sdi_users:users' 'sdi_sentence_models:sentence-models' 'sdi_ollama_models:ollama-models' 'sdi_letsencrypt:letsencrypt' 'sdi_nginx_tls:nginx-tls'; do
  volume=${spec%%:*}
  name=${spec#*:}
  [ -f "backups/${name}.tar.gz" ] || continue
  docker volume create "$volume"
  docker run --rm -v "$volume:/data" -v "$PWD/backups:/backup:ro" alpine \
    sh -c "tar xzf /backup/${name}.tar.gz -C /data"
done
docker compose up -d
```

Restore into empty volumes when possible. Restoring over current volumes merges files and may leave newer files behind. Confirm the restored document list and account access before removing the staging backup.

## ARM64 dependency notes

The backend image uses Python 3.11 on Debian Bookworm ARM64. PyTorch is installed explicitly from the CPU-only PyTorch index, before the remaining requirements, so the backend does not pull CUDA/GPU libraries. PyTorch's published release information lists Linux AArch64 support, and its CPU-only index includes an ARM64 path. `pypdfium2`, ONNX Runtime, NumPy, and Pillow publish ARM64 Linux artifacts for supported Python versions. RapidOCR itself is a Python wheel and relies on ONNX Runtime.

The pinned PyTorch 2.10 CPU index has a CPython 3.11 Linux ARM64 wheel, and `chroma-hnswlib` 0.7.6 publishes a CPython 3.11 manylinux ARM64 wheel. pypdfium2 and ONNX Runtime also publish Linux ARM64 artifacts, while RapidOCR is distributed as a platform-independent Python wheel. The remaining risk is full transitive resolution and runtime compatibility across all pinned packages; the Docker build on an ARM64 runner is still the final check. Preserve the tested Python/package pins used for that build.

Ollama publishes an ARM64 Docker image. CPU answer speed depends strongly on the server's ARM CPU and memory bandwidth; the configured 600-second request timeout and 360-second Nginx proxy timeout are intended to accommodate slower generation, but larger prompts or heavily loaded hosts can still exceed them.

## Updating

Back up first, fetch the approved source revision on the server, then run `docker compose up -d --build`. Named data volumes are retained by normal `up` operations. Do not use `docker compose down -v` unless intentionally deleting all persistent data.
