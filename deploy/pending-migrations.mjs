// Exit 0 when every migration in /migrate is already applied, 1 when some are not.
// The Prisma CLI is slow to start, and Cloud Run starts the app often, so it only runs when needed.
import { readdirSync } from 'node:fs'
import pg from 'pg'

async function main() {
  const wanted = readdirSync('/migrate/prisma/migrations', { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL })
  await db.connect()
  const { rows } = await db.query('SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL')
  await db.end()
  const done = new Set(rows.map((r) => r.migration_name))
  process.exit(wanted.every((m) => done.has(m)) ? 0 : 1)
}
main().catch(() => process.exit(1)) // e.g. a new, empty database
