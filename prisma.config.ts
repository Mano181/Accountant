import 'dotenv/config'
import { defineConfig } from 'prisma/config'

export default defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: {
    url: env('DATABASE_URL'),
  },
  migrations: {
    seed: 'tsx prisma/seed.ts',
  },
})

function env(key: string): string {
  const value = process.env[key]
  if (!value) throw new Error(`${key} is not set`)
  return value
}
