import Decimal from 'decimal.js'
import type { PrismaClient } from '@prisma/client'
import { partyOutstanding, supplierOutstanding } from './balances'
import { accountBalances } from './accounts'
import { verifyLedger } from './ledger'
import { trialBalance } from './ledger-reports'
import { balanceSheet } from './reports'
import { paidStatus, simulateMoney } from './vyapar-history-money-plan'
import type { HistoryDoc, VyaparHistory } from './vyapar-history-read'

/**
 * The cut-over check for a full Vyapar history import: every figure the data lets us verify, Vyapar's value against
 * the app's, as rows of OK / DIFF / INFO. No screen here (H3 draws one). `expectedFromModel` and `buildReport` are pure
 * and unit-tested; `readActual` reads the business; `reconcileHistory` runs all three.
 *
 * The report carries party names in `details` for the list of mismatches (it is for the owner's screen and download,
 * never logged). Rows marked INFO have no exact expectation (cash needs the owner to read Vyapar's "Cash in hand").
 */

const D0 = new Decimal(0)
const D = (v: Decimal.Value) => new Decimal(v)
const q = (v: Decimal.Value) => D(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
const dec = (v: { toString(): string } | null | undefined) => D(v == null ? 0 : v.toString())

export type CheckStatus = 'OK' | 'DIFF' | 'INFO'

export interface CheckDetail { ref: string; label: string; expected: string; actual: string; diff: string }
export interface CheckRow {
  key: string
  label: string
  /** Vyapar's value (null when there is none). */
  expected: string | null
  /** The app's value. */
  actual: string | null
  /** actual - expected. */
  diff: string | null
  status: CheckStatus
  note?: string
  details?: CheckDetail[]
}
export interface CheckReport { rows: CheckRow[]; ok: number; diff: number; info: number; /** No DIFF row. */ passed: boolean }

// ---------- what Vyapar says (pure) ----------

export interface Totals { count: number; total: Decimal }
export interface Expected {
  parties: { nameId: number; name: string; amount: Decimal }[]
  receivable: Totals
  payable: Totals
  items: { itemId: number; name: string; qty: Decimal; value: Decimal }[]
  docs: Record<string, Totals>
  /** Live sales and purchases by calendar month (YYYY-MM). */
  months: { sales: Map<string, Totals>; purchases: Map<string, Totals> }
  paymentsIn: Totals
  paymentsOut: Totals
  cashAtSale: Totals
  cashAtPurchase: Totals
  /** Money the importer should leave unallocated on each side (reserved opening links included). */
  unallocated: { in: Decimal; out: Decimal }
  /** Vyapar's own "unused" payments: amount less every link, opening links included. */
  vyaparUnused: { in: Totals; out: Totals }
  saleStatus: Record<'PAID' | 'PARTIAL' | 'UNPAID', number>
  purchaseStatus: Record<'PAID' | 'PARTIAL' | 'UNPAID', number>
  gst: { output: Decimal; input: Decimal }
  expenses: Totals
  /** The cash position the data implies; the file stores no current figure. */
  cash: Decimal
  /** Per Vyapar loan account: opening plus increases less principal repaid. */
  loans: { accountId: number; number: number; outstanding: Decimal }[]
  netting: Totals
  totalQty: Decimal
  totalValue: Decimal
}

const sumBy = <T>(xs: T[], f: (x: T) => Decimal.Value) => xs.reduce((t, x) => t.plus(f(x)), D0)
const tot = (xs: HistoryDoc[]): Totals => ({ count: xs.length, total: sumBy(xs, (d) => d.total) })
const monthOf = (docs: HistoryDoc[]) => {
  const m = new Map<string, Totals>()
  for (const d of docs) {
    const k = d.date.slice(0, 7)
    const cur = m.get(k) ?? { count: 0, total: D0 }
    m.set(k, { count: cur.count + 1, total: cur.total.plus(d.total) })
  }
  return m
}
/** GST on a document as Vyapar has it: tax on lines, document-level tax and tax on extra charges. */
const docTax = (d: HistoryDoc) => sumBy(d.lines, (l) => l.taxAmount).plus(d.taxAmount).plus(sumBy(d.extras, (e) => e.taxAmount))

export function expectedFromModel(model: VyaparHistory, spread = true): Expected {
  const sim = simulateMoney(model, spread)
  const parties = model.parties.map((p) => ({ nameId: p.nameId, name: p.name, amount: D(p.currentBalance) }))
  const positive = parties.filter((p) => p.amount.greaterThan(0))
  const negative = parties.filter((p) => p.amount.lessThan(0))

  const status = (docs: HistoryDoc[], paid: Map<number, Decimal>) => {
    const out = { PAID: 0, PARTIAL: 0, UNPAID: 0 }
    for (const d of docs) out[paidStatus(d.total, paid.get(d.txnId) ?? D0)]++
    return out
  }
  const unallocated = (ps: { txnId: number }[]) => sumBy(ps, (p) => sim.unallocated.get(p.txnId) ?? D0)
  const unused = (ps: { txnId: number; amount: string }[]): Totals => {
    const rows = ps.map((p) => D(p.amount).minus(sumBy(sim.plan.paymentAllocs.filter((a) => a.sourceTxn === p.txnId), (a) => a.amount)).minus(sim.plan.reservedPayment.get(p.txnId) ?? D0))
      .filter((v) => v.greaterThan(0))
    return { count: rows.length, total: sumBy(rows, (v) => v) }
  }

  // Cash position: opening + money in - money out, with the loan and adjustment types as the spec assumes them
  let cash = D(model.cash.opening)
    .plus(sumBy(model.paymentsIn, (p) => p.amount)).plus(sumBy(model.sales, (d) => d.cash))
    .minus(sumBy(model.paymentsOut, (p) => p.amount)).minus(sumBy(model.purchases, (d) => d.cash))
    .minus(sumBy(model.expenses.filter((e) => D(e.total).greaterThan(0)), (e) => e.total))
  for (const a of model.cashAdjustments) cash = a.type === 19 ? cash.plus(a.amount) : a.type === 20 ? cash.minus(a.amount) : cash
  for (const t of model.loanTxns) {
    const amount = D(t.principal).plus(t.interest)
    cash = t.type === 40 || t.type === 42 ? cash.plus(amount) : t.type === 41 || t.type === 43 ? cash.minus(amount) : cash
  }

  const imported = model.expenses.filter((e) => D(e.total).greaterThan(0))
  return {
    parties,
    receivable: { count: positive.length, total: sumBy(positive, (p) => p.amount) },
    payable: { count: negative.length, total: sumBy(negative, (p) => p.amount.negated()) },
    items: model.items.map((i) => ({ itemId: i.itemId, name: i.name, qty: D(i.fileQty), value: D(i.fileValue) })),
    docs: {
      sales: tot(model.sales), cancelledSales: tot(model.cancelledSales), purchases: tot(model.purchases), creditNotes: tot(model.creditNotes),
      debitNotes: tot(model.debitNotes), estimates: tot(model.estimates), proformas: tot(model.proformas), saleOrders: tot(model.saleOrders), challans: tot(model.challans),
    },
    months: { sales: monthOf(model.sales), purchases: monthOf(model.purchases) },
    paymentsIn: { count: model.paymentsIn.filter((p) => D(p.amount).greaterThan(0)).length, total: sumBy(model.paymentsIn, (p) => p.amount) },
    paymentsOut: { count: model.paymentsOut.filter((p) => D(p.amount).greaterThan(0)).length, total: sumBy(model.paymentsOut, (p) => p.amount) },
    cashAtSale: { count: model.sales.filter((d) => D(d.cash).greaterThan(0)).length, total: sumBy(model.sales, (d) => d.cash) },
    cashAtPurchase: { count: model.purchases.filter((d) => D(d.cash).greaterThan(0)).length, total: sumBy(model.purchases, (d) => d.cash) },
    unallocated: {
      in: unallocated(model.paymentsIn).plus(sumBy(model.sales, (d) => Decimal.max(D0, D(d.cash).minus(d.total)))),
      out: unallocated(model.paymentsOut).plus(sumBy(model.purchases, (d) => Decimal.max(D0, D(d.cash).minus(d.total)))),
    },
    vyaparUnused: { in: unused(model.paymentsIn), out: unused(model.paymentsOut) },
    saleStatus: status(model.sales, sim.salePaid),
    purchaseStatus: status(model.purchases, sim.purchasePaid),
    gst: { output: sumBy(model.sales, docTax), input: sumBy(model.purchases, docTax) },
    expenses: { count: imported.length, total: sumBy(imported, (e) => e.total) },
    cash,
    loans: model.loanAccounts.map((a, i) => ({
      accountId: a.id, number: i + 1,
      outstanding: D(a.opening)
        .plus(sumBy(model.loanTxns.filter((t) => t.accountId === a.id && t.type === 42), (t) => D(t.principal).plus(t.interest)))
        .minus(sumBy(model.loanTxns.filter((t) => t.accountId === a.id && t.type === 43), (t) => t.principal)),
    })),
    netting: { count: sim.plan.netting.count, total: sim.plan.netting.amount },
    totalQty: sumBy(model.items, (i) => i.fileQty),
    totalValue: sumBy(model.items, (i) => i.fileValue),
  }
}

// ---------- what the app holds (database reads) ----------

export interface Actual {
  /** App net balance per Vyapar party id: customer side less supplier side (positive = receivable). */
  partyNet: Map<number, Decimal>
  /** Per Vyapar item id. */
  items: Map<number, { qty: Decimal; value: Decimal }>
  docs: Record<string, Totals>
  months: { sales: Map<string, Totals>; purchases: Map<string, Totals> }
  paymentsIn: Totals
  paymentsOut: Totals
  cashAtSale: Totals
  cashAtPurchase: Totals
  unallocated: { in: Decimal; out: Decimal }
  saleStatus: Record<'PAID' | 'PARTIAL' | 'UNPAID', number>
  purchaseStatus: Record<'PAID' | 'PARTIAL' | 'UNPAID', number>
  gst: { output: Decimal; input: Decimal }
  expenses: Totals
  cash: Decimal
  loans: Map<number, Decimal>
  trialDifference: Decimal
  ledgerProblems: number
  balanceSheet: { date: string; difference: Decimal }[]
}

const TOL = D('0.005')

function row(key: string, label: string, expected: Decimal.Value | null, actual: Decimal.Value | null, o: { tolerance?: Decimal.Value; info?: boolean; note?: string; details?: CheckDetail[]; count?: boolean } = {}): CheckRow {
  const fmt = (v: Decimal.Value) => (o.count ? D(v).toFixed(0) : q(v).toFixed(2))
  const diff = expected !== null && actual !== null ? D(actual).minus(expected) : null
  const status: CheckStatus = o.info ? 'INFO' : diff !== null && diff.abs().lessThanOrEqualTo(o.tolerance ?? TOL) ? 'OK' : 'DIFF'
  return {
    key, label, expected: expected === null ? null : fmt(expected), actual: actual === null ? null : fmt(actual), diff: diff === null ? null : fmt(diff),
    status, ...(o.note ? { note: o.note } : {}), ...(o.details ? { details: o.details } : {}),
  }
}

/** A count row and a rupee row for one group. */
function pair(rows: CheckRow[], key: string, label: string, e: Totals, a: Totals, o: { info?: boolean; note?: string } = {}) {
  rows.push(row(`${key}.count`, `${label}: count`, e.count, a.count, { count: true, ...o }))
  rows.push(row(`${key}.total`, `${label}: amount`, e.total, a.total, o))
}

export function buildReport(e: Expected, a: Actual): CheckReport {
  const rows: CheckRow[] = []

  // ----- parties -----
  const partyBad: CheckDetail[] = []
  for (const p of e.parties) {
    const actual = a.partyNet.get(p.nameId) ?? D0
    if (q(actual).minus(q(p.amount)).abs().greaterThan(TOL)) partyBad.push({ ref: String(p.nameId), label: p.name, expected: q(p.amount).toFixed(2), actual: q(actual).toFixed(2), diff: q(actual.minus(p.amount)).toFixed(2) })
  }
  rows.push(row('parties.balance', 'Parties whose balance equals Vyapar', e.parties.length, e.parties.length - partyBad.length, { count: true, details: partyBad }))
  const net = [...a.partyNet.entries()].filter(([id]) => e.parties.some((p) => p.nameId === id)).map(([, v]) => v)
  const recv = net.filter((v) => v.greaterThan(0)), pay = net.filter((v) => v.lessThan(0))
  rows.push(row('receivable.total', 'Total receivable (net per party)', e.receivable.total, sumBy(recv, (v) => v)))
  rows.push(row('receivable.count', 'Parties owing us', e.receivable.count, recv.length, { count: true }))
  rows.push(row('payable.total', 'Total payable (net per party)', e.payable.total, sumBy(pay, (v) => v.negated())))
  rows.push(row('payable.count', 'Parties we owe', e.payable.count, pay.length, { count: true }))

  // ----- stock -----
  const itemBad: CheckDetail[] = [], valueBad: CheckDetail[] = []
  let appQty = D0, appValue = D0, expValue = D0, belowZeroValue = D0, belowZeroCount = 0
  for (const i of e.items) {
    const act = a.items.get(i.itemId) ?? { qty: D0, value: D0 }
    appQty = appQty.plus(act.qty)
    if (act.qty.minus(i.qty).abs().greaterThan('0.0005')) itemBad.push({ ref: String(i.itemId), label: i.name, expected: i.qty.toString(), actual: act.qty.toString(), diff: act.qty.minus(i.qty).toString() })
    // Vyapar values an item sold below zero at 0; the app keeps the provisional cost of the missing units
    // until their purchase is entered, so those items are reported separately, not compared.
    if (i.qty.lessThanOrEqualTo(0)) {
      if (!act.value.isZero()) { belowZeroCount++; belowZeroValue = belowZeroValue.plus(act.value) }
      continue
    }
    appValue = appValue.plus(act.value); expValue = expValue.plus(i.value)
    if (q(act.value).minus(q(i.value)).abs().greaterThan(TOL)) valueBad.push({ ref: String(i.itemId), label: i.name, expected: q(i.value).toFixed(2), actual: q(act.value).toFixed(2), diff: q(act.value.minus(i.value)).toFixed(2) })
  }
  rows.push(row('stock.qty.items', 'Items whose stock quantity equals Vyapar', e.items.length, e.items.length - itemBad.length, { count: true, details: itemBad }))
  rows.push(row('stock.qty.total', 'Total stock quantity', e.totalQty, appQty, { tolerance: '0.0005' }))
  rows.push(row('stock.value.total', 'Closing stock value (items in stock)', expValue, appValue, {
    details: valueBad, note: valueBad.length > 0 ? 'Equal only after the stock revaluation step (matchVyaparStockValue).' : undefined,
  }))
  if (belowZeroCount > 0) {
    rows.push({
      key: 'stock.value.belowZero', label: `Provisional cost on ${belowZeroCount} items sold below zero`, expected: '0.00', actual: q(belowZeroValue).toFixed(2), diff: null, status: 'INFO',
      note: 'Vyapar shows these at 0. The app keeps the cost of the units sold before they were bought; entering their purchases settles it.',
    })
  }

  // ----- documents -----
  const names: Record<string, string> = {
    sales: 'Sales (live)', cancelledSales: 'Cancelled sales', purchases: 'Purchases', creditNotes: 'Credit notes', debitNotes: 'Debit notes',
    estimates: 'Estimates', proformas: 'Proforma invoices', saleOrders: 'Sale orders', challans: 'Delivery challans',
  }
  for (const k of Object.keys(names)) {
    if (k === 'challans') rows.push(row('docs.challans.count', `${names[k]}: count`, e.docs[k].count, a.docs[k].count, { count: true }))
    else pair(rows, `docs.${k}`, names[k], e.docs[k], a.docs[k])
  }
  for (const side of ['sales', 'purchases'] as const) {
    for (const m of [...new Set([...e.months[side].keys(), ...a.months[side].keys()])].sort()) {
      const ex = e.months[side].get(m) ?? { count: 0, total: D0 }, ac = a.months[side].get(m) ?? { count: 0, total: D0 }
      const r = row(`months.${side}.${m}`, `${side === 'sales' ? 'Sales' : 'Purchases'} in ${m}`, ex.total, ac.total, { note: `${ex.count} documents in Vyapar, ${ac.count} here` })
      if (ex.count !== ac.count) r.status = 'DIFF'
      rows.push(r)
    }
  }

  // ----- payments -----
  pair(rows, 'payments.in', 'Payments received', e.paymentsIn, a.paymentsIn)
  pair(rows, 'payments.out', 'Payments made', e.paymentsOut, a.paymentsOut)
  pair(rows, 'payments.cashAtSale', 'Cash taken at the time of a sale', e.cashAtSale, a.cashAtSale)
  pair(rows, 'payments.cashAtPurchase', 'Cash paid at the time of a purchase', e.cashAtPurchase, a.cashAtPurchase)
  rows.push(row('advances.in', 'Customer advances left unallocated', e.unallocated.in, a.unallocated.in, {
    note: `Vyapar had ${e.vyaparUnused.in.count} unused payments (${q(e.vyaparUnused.in.total).toFixed(2)}); the rest is spread over open invoices, plus part of a payment linked to a party opening.`,
  }))
  rows.push(row('advances.out', 'Supplier advances left unallocated', e.unallocated.out, a.unallocated.out, {
    note: `Vyapar had ${e.vyaparUnused.out.count} unused payments (${q(e.vyaparUnused.out.total).toFixed(2)}).`,
  }))
  for (const s of ['PAID', 'PARTIAL', 'UNPAID'] as const) {
    rows.push(row(`status.sales.${s}`, `Sales ${s.toLowerCase()}`, e.saleStatus[s], a.saleStatus[s], { count: true }))
  }
  for (const s of ['PAID', 'PARTIAL', 'UNPAID'] as const) {
    rows.push(row(`status.purchases.${s}`, `Purchases ${s.toLowerCase()}`, e.purchaseStatus[s], a.purchaseStatus[s], { count: true }))
  }
  rows.push(row('netting.skipped', 'Sale-to-purchase netting links not imported', e.netting.total, null, { info: true, note: `${e.netting.count} links; both documents stay open (the party's net balance is unaffected).` }))

  // ----- GST, expenses, cash, loans -----
  const gstNote = 'Line-level rounding can differ by a paisa on a few lines.'
  rows.push(row('gst.output', 'GST on sales', e.gst.output, a.gst.output, { tolerance: 1, note: gstNote }))
  rows.push(row('gst.input', 'GST on purchases (not claimable: unregistered suppliers)', e.gst.input, a.gst.input, { tolerance: 1, note: gstNote }))
  pair(rows, 'expenses', 'Expenses', e.expenses, a.expenses)
  rows.push(row('cash.position', 'Cash account balance', e.cash, a.cash, { info: true, note: 'Derived from the file; confirm against Vyapar "Cash in hand".' }))
  for (const l of e.loans) rows.push(row(`loans.${l.number}`, `Loan ${l.number} outstanding`, l.outstanding, a.loans.get(l.accountId) ?? D0))

  // ----- books -----
  rows.push(row('ledger.trial', 'Trial balance: debits less credits', 0, a.trialDifference))
  rows.push(row('ledger.verify', 'General ledger entries missing, stale or orphaned', 0, a.ledgerProblems, { count: true }))
  for (const b of a.balanceSheet) rows.push(row(`books.balanceSheet.${b.date}`, `Balance sheet difference at ${b.date}`, 0, b.difference))

  const count = (s: CheckStatus) => rows.filter((r) => r.status === s).length
  return { rows, ok: count('OK'), diff: count('DIFF'), info: count('INFO'), passed: count('DIFF') === 0 }
}

// ---------- reading the business ----------

const STATUSES = ['PAID', 'PARTIAL', 'UNPAID'] as const

export async function readActual(db: PrismaClient, businessId: string, model: VyaparHistory): Promise<Actual> {
  const maps = await db.vyaparImportMap.findMany({ where: { businessId }, select: { kind: true, vyaparId: true, appId: true } })
  const of = (kind: string) => new Map(maps.filter((m) => m.kind === kind).map((m) => [m.vyaparId, m.appId]))
  const partyMap = of('PARTY'), itemMap = of('ITEM')

  const [cust, supp] = await Promise.all([partyOutstanding(businessId), supplierOutstanding(businessId)])
  const partyNet = new Map<number, Decimal>()
  for (const p of model.parties) {
    const id = partyMap.get(String(p.nameId))
    if (id) partyNet.set(p.nameId, (cust.get(id) ?? D0).minus(supp.get(id) ?? D0))
  }

  const itemRows = await db.item.findMany({ where: { businessId }, select: { id: true, stockQty: true, stockValue: true } })
  const byApp = new Map(itemRows.map((i) => [i.id, i]))
  const items = new Map<number, { qty: Decimal; value: Decimal }>()
  for (const i of model.items) {
    const r = byApp.get(itemMap.get(String(i.itemId)) ?? '')
    if (r) items.set(i.itemId, { qty: dec(r.stockQty), value: dec(r.stockValue) })
  }

  const [invoices, purchases, cns, dns, estimates, orders, challans] = await Promise.all([
    db.invoice.findMany({ where: { businessId }, select: { date: true, total: true, status: true, cgstAmt: true, sgstAmt: true, igstAmt: true } }),
    db.purchase.findMany({ where: { businessId }, select: { date: true, total: true, status: true, cgstAmt: true, sgstAmt: true, igstAmt: true } }),
    db.creditNote.aggregate({ where: { businessId }, _count: true, _sum: { total: true } }),
    db.debitNote.aggregate({ where: { businessId }, _count: true, _sum: { total: true } }),
    db.estimate.groupBy({ by: ['kind'], where: { businessId }, _count: true, _sum: { total: true } }),
    db.saleOrder.aggregate({ where: { businessId }, _count: true, _sum: { total: true } }),
    db.deliveryChallan.count({ where: { businessId } }),
  ])
  const t = (rows: { total: { toString(): string } }[]): Totals => ({ count: rows.length, total: sumBy(rows, (r) => r.total.toString()) })
  const live = invoices.filter((i) => i.status !== 'CANCELLED'), cancelled = invoices.filter((i) => i.status === 'CANCELLED')
  const livePurchases = purchases.filter((p) => p.status !== 'CANCELLED')
  const est = (kind: string) => estimates.find((x) => x.kind === kind)
  const agg = (x: { _count: number; _sum: { total: { toString(): string } | null } } | undefined): Totals => ({ count: x?._count ?? 0, total: dec(x?._sum.total) })
  const months = (rows: { date: Date; total: { toString(): string } }[]) => {
    const m = new Map<string, Totals>()
    for (const r of rows) {
      const k = r.date.toISOString().slice(0, 7)
      const cur = m.get(k) ?? { count: 0, total: D0 }
      m.set(k, { count: cur.count + 1, total: cur.total.plus(r.total.toString()) })
    }
    return m
  }
  const statusCount = (rows: { status: string }[]) => {
    const out = { PAID: 0, PARTIAL: 0, UNPAID: 0 }
    for (const r of rows) if ((STATUSES as readonly string[]).includes(r.status)) out[r.status as (typeof STATUSES)[number]]++
    return out
  }

  // Payments, classified by the import map: standalone payments and the cash taken at the time of a document
  const payments = await db.payment.findMany({ where: { businessId }, select: { id: true, amount: true, allocations: { select: { amount: true } } } })
  const ppayments = await db.purchasePayment.findMany({ where: { businessId }, select: { id: true, amount: true, discount: true, allocations: { select: { amount: true } } } })
  const ids = (...kinds: string[]) => new Set(kinds.flatMap((k) => [...of(k).values()]))
  const standaloneIn = ids('PAYMENT'), atSale = ids('CASHSALE'), standaloneOut = ids('PPAYMENT'), atPurchase = ids('CASHPURCHASE')
  const sumPay = (rows: typeof payments, set: Set<string>): Totals => { const r = rows.filter((p) => set.has(p.id)); return { count: r.length, total: sumBy(r, (p) => p.amount.toString()) } }
  const sumPpay = (rows: typeof ppayments, set: Set<string>): Totals => { const r = rows.filter((p) => set.has(p.id)); return { count: r.length, total: sumBy(r, (p) => p.amount.toString()) } }
  const free = (rows: typeof payments) => sumBy(rows, (p) => dec(p.amount).minus(sumBy(p.allocations, (x) => x.amount.toString())))

  const expenseIds = ids('EXPENSE')
  const expenseRows = await db.expense.findMany({ where: { businessId }, select: { id: true, amount: true } })

  // Loans: each Vyapar account is a Loan, an increase (type 42) is another Loan on the same account
  const loans = await db.loan.findMany({ where: { businessId }, select: { id: true, principalAmt: true, payments: { select: { amount: true, type: true } } } })
  const loanOut = new Map(loans.map((l) => [l.id, dec(l.principalAmt).minus(sumBy(l.payments.filter((p) => p.type !== 'INTEREST'), (p) => p.amount.toString()))]))
  const loanMap = of('LOAN'), txnMap = of('LOANTXN')
  const loansByAccount = new Map<number, Decimal>()
  for (const acc of model.loanAccounts) {
    let total = loanOut.get(loanMap.get(String(acc.id)) ?? '') ?? D0
    for (const tx of model.loanTxns.filter((x) => x.accountId === acc.id && x.type === 42)) total = total.plus(loanOut.get(txnMap.get(String(tx.id)) ?? '') ?? D0)
    loansByAccount.set(acc.id, total)
  }

  // Books: trial balance, ledger integrity, balance sheet at the start, the end of each month and the day after the last entry
  const far = new Date(Date.UTC(9999, 0, 1))
  const tb = await trialBalance(businessId, far)
  const problems = await verifyLedger(businessId, db)
  const last = model.backupRange?.to ?? '2026-12-31'
  const lastDay = new Date(`${last}T00:00:00Z`)
  const candidates = new Set<string>([model.backupRange?.from ?? last])
  for (const m of [...months(live).keys()]) {
    const [y, mo] = m.split('-').map(Number)
    candidates.add(new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10))
  }
  candidates.add(new Date(lastDay.getTime() + 86_400_000).toISOString().slice(0, 10))
  const dates = [...candidates].sort()
  const picked = dates.length <= 6 ? dates : [dates[0], ...dates.slice(1, -1).filter((_, i, arr) => i % Math.ceil(arr.length / 4) === 0).slice(0, 4), dates[dates.length - 1]]
  const sheets: Actual['balanceSheet'] = []
  for (const d of picked) sheets.push({ date: d, difference: (await balanceSheet(businessId, new Date(`${d}T00:00:00Z`))).difference })

  const accounts = await accountBalances(businessId)
  const tax = (rows: { cgstAmt: { toString(): string }; sgstAmt: { toString(): string }; igstAmt: { toString(): string } }[]) =>
    sumBy(rows, (r) => dec(r.cgstAmt).plus(dec(r.sgstAmt)).plus(dec(r.igstAmt)))

  return {
    partyNet, items,
    docs: {
      sales: t(live), cancelledSales: t(cancelled), purchases: t(livePurchases), creditNotes: agg(cns), debitNotes: agg(dns),
      estimates: agg(est('ESTIMATE')), proformas: agg(est('PROFORMA')), saleOrders: agg(orders), challans: { count: challans, total: D0 },
    },
    months: { sales: months(live), purchases: months(livePurchases) },
    paymentsIn: sumPay(payments, standaloneIn), paymentsOut: sumPpay(ppayments, standaloneOut),
    cashAtSale: sumPay(payments, atSale), cashAtPurchase: sumPpay(ppayments, atPurchase),
    unallocated: { in: free(payments), out: sumBy(ppayments, (p) => dec(p.amount).plus(dec(p.discount)).minus(sumBy(p.allocations, (x) => x.amount.toString()))) },
    saleStatus: statusCount(live), purchaseStatus: statusCount(livePurchases),
    gst: { output: tax(live), input: tax(livePurchases) },
    expenses: { count: expenseRows.filter((x) => expenseIds.has(x.id)).length, total: sumBy(expenseRows.filter((x) => expenseIds.has(x.id)), (x) => x.amount.toString()) },
    cash: accounts.cash, loans: loansByAccount,
    trialDifference: tb.debit.minus(tb.credit), ledgerProblems: problems.length, balanceSheet: sheets,
  }
}

/** Compare a finished import with the backup it came from. */
export async function reconcileHistory(db: PrismaClient, businessId: string, model: VyaparHistory, options: { spreadAdvances?: boolean } = {}): Promise<CheckReport> {
  return buildReport(expectedFromModel(model, options.spreadAdvances ?? true), await readActual(db, businessId, model))
}
