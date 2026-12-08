#!/bin/sh
# Restore a backup into a NEW database in the production stack. It never touches the live one.
#
#   AGE_IDENTITY=~/age-identity.txt ./scripts/restore.sh <backup.dump.age | backup.dump> [new_db_name]
#
# - The .dump.age files in your off-site storage are encrypted: AGE_IDENTITY is the private key file
#   made by `age-keygen` (kept offline). Plain .dump files (from "Download latest backup") need no key.
# - Needs the `age` command wherever you run it (apt install age / brew install age).
# - new_db_name defaults to restore_YYYYMMDD_HHMMSS. Check the data there, e.g.:
#     docker compose -f docker-compose.prod.yml --env-file .env.prod exec db psql -U accountant -d <new_db_name> -c 'SELECT count(*) FROM "Invoice"'
#   To make the restored copy the live one, set POSTGRES_DB=<new_db_name> in .env.prod and run `up -d` again.
# ENV_FILE (default .env.prod) and COMPOSE_PROJECT_NAME are passed through to docker compose.
set -eu
cd "$(dirname "$0")/.."

file=${1:?usage: restore.sh <backup.dump.age|backup.dump> [new_db_name]}
new=${2:-restore_$(date +%Y%m%d_%H%M%S)}
env_file=${ENV_FILE:-.env.prod}
dc="docker compose -f docker-compose.prod.yml --env-file $env_file"

case "$new" in *[!A-Za-z0-9_]*|"") echo "database name may use letters, digits and _ only" >&2; exit 2 ;; esac
live=$(sed -n 's/^POSTGRES_DB=//p' "$env_file" | tail -1)
[ "$new" != "${live:-accountant}" ] || { echo "refusing to restore over the live database" >&2; exit 2; }
[ -f "$file" ] || { echo "no such file: $file" >&2; exit 2; }

if [ "${file##*.}" = age ]; then
  command -v age > /dev/null || { echo "the age command is not installed (brew install age / apt install age)" >&2; exit 2; }
  : "${AGE_IDENTITY:?set AGE_IDENTITY to your private key file (the one from age-keygen)}"
  decrypt() { age -d -i "$AGE_IDENTITY" "$file"; }
else
  decrypt() { cat "$file"; }
fi

$dc exec -T db psql -U accountant -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE $new"
decrypt | $dc exec -T db pg_restore -U accountant -d "$new" --no-owner --exit-on-error
echo "Restored into database '$new'. Row counts:"
$dc exec -T db psql -U accountant -d "$new" -Atc \
  "SELECT 'Users: ' || count(*) FROM \"User\" UNION ALL SELECT 'Businesses: ' || count(*) FROM \"Business\" UNION ALL SELECT 'Invoices: ' || count(*) FROM \"Invoice\""
