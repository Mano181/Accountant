#!/bin/sh
# Start command on Render: apply database updates, then run the app.
set -eu
# Render gives the public https address; middleware.ts needs it to find the sign-in cookie.
export AUTH_URL="${AUTH_URL:-${RENDER_EXTERNAL_URL:?set AUTH_URL to the public https address}}"
export AUTH_TRUST_HOST=true
export HOSTNAME=0.0.0.0
node pending-migrations.mjs || (cd /migrate && ./node_modules/.bin/prisma migrate deploy)
exec node server.js
