#!/bin/sh
# Build and deploy tinker-forever on the home server. Host paths come from .env (see .env.example).

set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
if [ -f "$SCRIPT_DIR/.env" ]; then
    set -a; . "$SCRIPT_DIR/.env"; set +a
fi
: "${TF_DATA_DIR:?Set TF_DATA_DIR in .env (see .env.example)}"
: "${TF_SECRETS_FILE:?Set TF_SECRETS_FILE in .env (see .env.example)}"

if [ ! -f "$TF_SECRETS_FILE" ]; then
    echo "Missing $TF_SECRETS_FILE (BNET_CLIENT_ID, BNET_CLIENT_SECRET, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID)." >&2
    exit 1
fi
mkdir -p "$TF_DATA_DIR"
[ -f "$TF_DATA_DIR/config.toml" ] || cp "$SCRIPT_DIR/config.example.toml" "$TF_DATA_DIR/config.toml"

echo "Deploying tinker-forever..."
docker compose --project-directory "$SCRIPT_DIR" -f "$SCRIPT_DIR/docker-compose.yml" up -d --build

echo "Deployment complete. Logs: docker logs -f tinker-forever-ahwatch (or Dozzle :8080). Page: http://$(hostname):8095"
