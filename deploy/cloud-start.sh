#!/bin/sh
# Start command on Cloud Run: apply new database updates, then run the app.
set -eu
: "${AUTH_URL:?set AUTH_URL to the public https address}"
export AUTH_TRUST_HOST=true
export HOSTNAME=0.0.0.0
node pending-migrations.mjs || (cd /migrate && ./node_modules/.bin/prisma migrate deploy)
exec node server.js
