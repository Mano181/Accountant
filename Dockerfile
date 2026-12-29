# ── 1. deps ──────────────────────────────────────────────────────────────────
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci

# ── 2. build ─────────────────────────────────────────────────────────────────
FROM node:22-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NODE_OPTIONS=--no-experimental-webstorage
ENV NEXT_TELEMETRY_DISABLED=1
# prisma generate and next build both need DATABASE_URL to be non-empty;
# a dummy value is fine — no real DB connection is made during build
ENV DATABASE_URL=postgresql://x:x@localhost/x
RUN npx prisma generate
RUN npm run build

# ── 3. runner ────────────────────────────────────────────────────────────────
FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_OPTIONS=--no-experimental-webstorage

RUN addgroup --system --gid 1001 nodejs \
 && adduser  --system --uid 1001 nextjs

# standalone output + static assets
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static    ./.next/static
# manifest, icons and the service worker (standalone output does not include public/)
COPY --from=builder --chown=nextjs:nodejs /app/public          ./public

# prisma client (used at runtime by server actions)
COPY --from=builder /app/node_modules/.prisma              ./node_modules/.prisma
COPY --from=builder /app/node_modules/@prisma/client       ./node_modules/@prisma/client
COPY --from=builder /app/node_modules/@prisma/adapter-pg   ./node_modules/@prisma/adapter-pg
COPY --from=builder /app/node_modules/pg                   ./node_modules/pg
COPY --from=builder /app/node_modules/pg-pool              ./node_modules/pg-pool
COPY --from=builder /app/node_modules/pg-protocol          ./node_modules/pg-protocol
COPY --from=builder /app/node_modules/pg-types             ./node_modules/pg-types
COPY --from=builder /app/prisma                            ./prisma

USER nextjs
EXPOSE 3000
CMD ["node", "server.js"]

# ── 4. render (free hosting: Render + Neon, see DEPLOY-FREE.md) ──────────────
# Last stage because Render always builds the last one; the compose files ask for `runner`.
# Render's free plan has no pre-deploy step, so this image also carries the Prisma CLI.
FROM node:22-alpine AS migrate-cli
WORKDIR /migrate
COPY package-lock.json /tmp/
RUN npm install --no-audit --no-fund \
  "prisma@$(node -p "require('/tmp/package-lock.json').packages['node_modules/prisma'].version")" \
  "dotenv@$(node -p "require('/tmp/package-lock.json').packages['node_modules/dotenv'].version")"
COPY prisma.config.ts ./
COPY prisma ./prisma

FROM runner AS render
COPY --from=migrate-cli /migrate /migrate
COPY deploy/pending-migrations.mjs ./
COPY deploy/render-start.sh /render-start.sh
CMD ["/bin/sh", "/render-start.sh"]
