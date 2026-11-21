import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'

const connectionString = process.env.DATABASE_URL

if (!connectionString) {
  throw new Error(
    'DATABASE_URL is not set — copy .env.example to .env and fill it in.',
  )
}

const dev = process.env.NODE_ENV !== 'production'

function createPrismaClient() {
  const adapter = new PrismaPg({ connectionString: connectionString! })
  return new PrismaClient({
    adapter,
    log: dev ? ['warn', 'error'] : ['error'],
  })
}

declare global {
  // biome-ignore lint: next.js requires global var for singleton pattern
  var __prisma: PrismaClient | undefined
}

export const prisma: PrismaClient = dev
  ? (globalThis.__prisma ?? (globalThis.__prisma = createPrismaClient()))
  : createPrismaClient()
