/**
 * Read-only data health check. Never writes. Run: npx tsx prisma/health-check.ts
 * Connects to DATABASE_URL (Docker DB on :5433 via .env).
 * Exit code 1 if any inconsistency is found.
 */
import 'dotenv/config'
import { prisma } from '../lib/db'
import { partyOutstanding, partyStatement } from '../lib/balances'

type Row = Record<string, unknown>
let problems = 0

function report(title: string, rows: Row[]) {
  if (rows.length === 0) {
    console.log(`OK    ${title}`)
    return
  }
  problems += rows.length
  console.log(`FAIL  ${title} — ${rows.length} row(s)`)
  for (const r of rows.slice(0, 20)) console.log('      ', JSON.stringify(r))
  if (rows.length > 20) console.log(`       … and ${rows.length - 20} more`)
}

async function main() {
  report(
    'Invoice.amountPaid matches allocations (payments + credit notes, capped at total)',
    await prisma.$queryRawUnsafe<Row[]>(`
      SELECT i.number, i."businessId", i.total::text, i."amountPaid"::text AS stored,
             LEAST(i.total, COALESCE(p.s,0) + COALESCE(c.s,0))::text AS expected
      FROM "Invoice" i
      LEFT JOIN (SELECT "invoiceId", SUM(amount) s FROM "PaymentAllocation" GROUP BY 1) p ON p."invoiceId" = i.id
      LEFT JOIN (SELECT "invoiceId", SUM(amount) s FROM "CreditNoteAllocation" GROUP BY 1) c ON c."invoiceId" = i.id
      WHERE i."amountPaid" <> LEAST(i.total, COALESCE(p.s,0) + COALESCE(c.s,0))`),
  )

  report(
    'Purchase.amountPaid matches allocations (payments + debit notes, capped at total)',
    await prisma.$queryRawUnsafe<Row[]>(`
      SELECT pu."billNo", pu."businessId", pu.total::text, pu."amountPaid"::text AS stored,
             LEAST(pu.total, COALESCE(p.s,0) + COALESCE(d.s,0))::text AS expected
      FROM "Purchase" pu
      LEFT JOIN (SELECT "purchaseId", SUM(amount) s FROM "PurchasePaymentAllocation" GROUP BY 1) p ON p."purchaseId" = pu.id
      LEFT JOIN (SELECT "purchaseId", SUM(amount) s FROM "DebitNoteAllocation" GROUP BY 1) d ON d."purchaseId" = pu.id
      WHERE pu."amountPaid" <> LEAST(pu.total, COALESCE(p.s,0) + COALESCE(d.s,0))`),
  )

  report(
    'Invoices not over-allocated beyond their total',
    await prisma.$queryRawUnsafe<Row[]>(`
      SELECT i.number, i.total::text, (COALESCE(p.s,0) + COALESCE(c.s,0))::text AS allocated
      FROM "Invoice" i
      LEFT JOIN (SELECT "invoiceId", SUM(amount) s FROM "PaymentAllocation" GROUP BY 1) p ON p."invoiceId" = i.id
      LEFT JOIN (SELECT "invoiceId", SUM(amount) s FROM "CreditNoteAllocation" GROUP BY 1) c ON c."invoiceId" = i.id
      WHERE COALESCE(p.s,0) + COALESCE(c.s,0) > i.total`),
  )

  report(
    'Payments not allocated beyond their amount (customer payments)',
    await prisma.$queryRawUnsafe<Row[]>(`
      SELECT pay.id, pay.amount::text, a.s::text AS allocated
      FROM "Payment" pay JOIN (SELECT "paymentId", SUM(amount) s FROM "PaymentAllocation" GROUP BY 1) a ON a."paymentId" = pay.id
      WHERE a.s > pay.amount`),
  )

  report(
    'Payments not allocated beyond their amount (supplier payments)',
    await prisma.$queryRawUnsafe<Row[]>(`
      SELECT pay.id, pay.amount::text, a.s::text AS allocated
      FROM "PurchasePayment" pay JOIN (SELECT "paymentId", SUM(amount) s FROM "PurchasePaymentAllocation" GROUP BY 1) a ON a."paymentId" = pay.id
      WHERE a.s > pay.amount`),
  )

  report(
    'Item.stockQty equals sum of StockLedger',
    await prisma.$queryRawUnsafe<Row[]>(`
      SELECT it.name, it."businessId", it."stockQty"::text AS cached, COALESCE(l.s,0)::text AS ledger
      FROM "Item" it
      LEFT JOIN (SELECT "itemId", SUM("qtyDelta") s FROM "StockLedger" GROUP BY 1) l ON l."itemId" = it.id
      WHERE it."stockQty" <> COALESCE(l.s,0)`),
  )

  // Informational only (negative stock is allowed by design — shown for awareness)
  const neg = await prisma.$queryRawUnsafe<Row[]>(
    `SELECT name, "stockQty"::text FROM "Item" WHERE "stockQty" < 0 ORDER BY "stockQty" LIMIT 20`,
  )
  console.log(`INFO  Items with negative stock: ${neg.length}`)
  for (const r of neg) console.log('      ', JSON.stringify(r))

  // Party statement closing must equal partyOutstanding (spec invariant)
  const businesses = await prisma.business.findMany({ select: { id: true, name: true } })
  const mismatches: Row[] = []
  for (const b of businesses) {
    const outstanding = await partyOutstanding(b.id)
    const parties = await prisma.party.findMany({ where: { businessId: b.id }, select: { id: true, name: true } })
    for (const p of parties) {
      const st = await partyStatement(b.id, p.id)
      const o = outstanding.get(p.id)
      if (o && !st.closing.equals(o)) {
        mismatches.push({ business: b.name, party: p.name, statement: st.closing.toFixed(2), outstanding: o.toFixed(2) })
      }
    }
  }
  report('Party statement closing equals partyOutstanding', mismatches)

  console.log(problems === 0 ? '\nAll checks passed.' : `\n${problems} problem row(s) found. Nothing was modified.`)
  await prisma.$disconnect()
  process.exit(problems === 0 ? 0 : 1)
}

main().catch(async (e) => {
  console.error(e)
  await prisma.$disconnect()
  process.exit(2)
})
