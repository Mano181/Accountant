/**
 * Read-only data health check. Never writes. Run: npx tsx prisma/health-check.ts
 * Connects to DATABASE_URL (Docker DB on :5433 via .env).
 * Exit code 1 if any inconsistency is found.
 */
import 'dotenv/config'
import Decimal from 'decimal.js'
import { prisma } from '../lib/db'
import { partyOutstanding, partyStatement } from '../lib/balances'
import { balanceSheet } from '../lib/reports'
import { legacyBalanceSheet } from '../lib/reports-legacy'
import { verifyLedger } from '../lib/ledger'
import { trialBalance, partyBalances } from '../lib/ledger-reports'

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

  report(
    'Item.stockValue equals the value total of the StockLedger',
    await prisma.$queryRawUnsafe<Row[]>(`
      SELECT it.name, it."businessId", it."stockValue"::text AS cached, COALESCE(l.s,0)::text AS ledger
      FROM "Item" it
      LEFT JOIN (SELECT "itemId", SUM("valueDelta") s FROM "StockLedger" GROUP BY 1) l ON l."itemId" = it.id
      WHERE ABS(it."stockValue" - COALESCE(l.s,0)) > 0.01`),
  )

  report(
    'Every payment, expense and loan flow is posted to an account',
    await prisma.$queryRawUnsafe<Row[]>(`
      SELECT 'Payment' AS kind, id, amount::text FROM "Payment" WHERE "accountId" IS NULL
      UNION ALL SELECT 'PurchasePayment', id, amount::text FROM "PurchasePayment" WHERE "accountId" IS NULL
      UNION ALL SELECT 'Expense', id, amount::text FROM "Expense" WHERE "accountId" IS NULL
      UNION ALL SELECT 'LoanPayment', id, amount::text FROM "LoanPayment" WHERE "accountId" IS NULL
      UNION ALL SELECT 'Loan', id, "principalAmt"::text FROM "Loan" WHERE "accountId" IS NULL`),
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

  // The balance sheet must balance for every business: assets = liabilities + capital
  const unbalanced: Row[] = []
  const tomorrow = new Date(Date.now() + 36 * 60 * 60 * 1000)
  for (const biz of businesses) {
    const bs = await balanceSheet(biz.id, tomorrow)
    if (!bs.balanced) {
      unbalanced.push({ business: biz.name, assets: bs.totalAssets.toFixed(2), liabilities: bs.totalLiabilities.toFixed(2), capital: bs.totalEquity.toFixed(2), difference: bs.difference.toFixed(2) })
    }
  }
  report('Balance sheet balances (assets = liabilities + capital)', unbalanced)

  // The general ledger: exactly what the documents say, balanced, and in agreement with the other books
  const ledgerProblems: Row[] = []
  const tbProblems: Row[] = []
  const partyProblems: Row[] = []
  const legacyProblems: Row[] = []
  for (const biz of businesses) {
    for (const p of await verifyLedger(biz.id)) {
      ledgerProblems.push({ business: biz.name, kind: p.kind, source: `${p.sourceType} ${p.sourceId}`, detail: p.detail.split('\n')[0] })
    }
    const tb = await trialBalance(biz.id, tomorrow)
    if (!tb.debit.equals(tb.credit)) tbProblems.push({ business: biz.name, debit: tb.debit.toFixed(4), credit: tb.credit.toFixed(4) })
    if (tb.rows.some((r) => r.key === 'MONEY_UNASSIGNED' && !r.balance.isZero())) {
      tbProblems.push({ business: biz.name, issue: 'money posted without an account' })
    }

    const outstanding = await partyOutstanding(biz.id)
    const debtors = await partyBalances(biz.id, 'DEBTORS')
    for (const [id, owed] of outstanding) {
      const inLedger = debtors.get(id) ?? new Decimal(0)
      if (!inLedger.minus(owed).abs().lessThan(0.01)) partyProblems.push({ business: biz.name, party: id, ledger: inLedger.toFixed(2), balances: owed.toFixed(2) })
    }

    const gl = await balanceSheet(biz.id, tomorrow)
    const old = await legacyBalanceSheet(biz.id, tomorrow)
    for (const k of ['cash', 'bank', 'chequesInHand', 'accountsReceivable', 'inventoryValue', 'accountsPayable', 'loansOutstanding', 'gstPayable', 'capital', 'retainedEarnings'] as const) {
      if (!gl[k].minus(old[k]).abs().lessThan(0.01)) legacyProblems.push({ business: biz.name, line: k, ledger: gl[k].toFixed(2), documents: old[k].toFixed(2) })
    }
  }
  report('Ledger entries match their documents (none missing, stale or orphaned)', ledgerProblems)
  report('Ledger debits equal credits, and no money is missing an account', tbProblems)
  report('Customer balances in the ledger equal partyOutstanding', partyProblems)
  report('Balance sheet from the ledger equals the one computed from documents', legacyProblems)

  console.log(problems === 0 ? '\nAll checks passed.' : `\n${problems} problem row(s) found. Nothing was modified.`)
  await prisma.$disconnect()
  process.exit(problems === 0 ? 0 : 1)
}

main().catch(async (e) => {
  console.error(e)
  await prisma.$disconnect()
  process.exit(2)
})
