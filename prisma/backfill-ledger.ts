/**
 * Rebuild the general ledger from the source records (invoices, payments, expenses, stock...) for
 * every business, or one: npx tsx prisma/backfill-ledger.ts [businessId]
 * Safe to run any time; it replaces each business's entries with what the records say now.
 */
import 'dotenv/config'
import { prisma } from '../lib/db'
import { rebuildLedger } from '../lib/ledger'

async function main() {
  const only = process.argv[2]
  const businesses = await prisma.business.findMany({
    where: only ? { id: only } : {},
    select: { id: true, name: true },
  })
  for (const b of businesses) {
    const { entries } = await rebuildLedger(b.id)
    console.log(`${b.name}: ${entries} journal entries`)
  }
  await prisma.$disconnect()
}

main().catch(async (e) => {
  console.error(e)
  await prisma.$disconnect()
  process.exit(1)
})
