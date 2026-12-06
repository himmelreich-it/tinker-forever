#!/bin/sh
# Build and deploy tinker-forever on the home server: web server and worker,
# data in an existing Postgres. TF_SECRETS_FILE comes from .env (see .env.example).

set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
if [ -f "$SCRIPT_DIR/.env" ]; then
    set -a; . "$SCRIPT_DIR/.env"; set +a
fi
: "${TF_SECRETS_FILE:?Set TF_SECRETS_FILE in .env (see .env.example)}"

if [ ! -f "$TF_SECRETS_FILE" ]; then
    echo "Missing $TF_SECRETS_FILE (DATABASE_URL, BNET_*, optional FOREVERDB_API_KEY, TELEGRAM_*; see tinker-forever.env.example)." >&2
    exit 1
fi
grep -q '^DATABASE_URL=.' "$TF_SECRETS_FILE" || { echo "DATABASE_URL is not set in $TF_SECRETS_FILE." >&2; exit 1; }

echo "Deploying tinker-forever..."
docker compose --project-directory "$SCRIPT_DIR" -f "$SCRIPT_DIR/docker-compose.yml" up -d --build

echo "Deployed. Logs: docker logs -f tinker-forever-worker (or Dozzle). Page: http://$(hostname):8095"
