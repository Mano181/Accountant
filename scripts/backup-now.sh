#!/bin/sh
# Run a backup right now (dump, encrypt, upload, status.json) in the production stack.
# Usage, from the repo root on the server:  ./scripts/backup-now.sh
# ENV_FILE (default .env.prod) and COMPOSE_PROJECT_NAME are passed through to docker compose.
set -eu
cd "$(dirname "$0")/.."
exec docker compose -f docker-compose.prod.yml --env-file "${ENV_FILE:-.env.prod}" exec backup /bin/sh /backup-prod.sh once
