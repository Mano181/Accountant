import Decimal from 'decimal.js'
import { prisma } from './db'
import { money } from './gst'
import { accountBalances, type AccountBalance } from './accounts'
import { STOCK_FAMILIES } from './stock'

const dec = (v: { toString(): string } | null | undefined) => new Decimal(v == null ? 0 : v.toString())
const ZERO = new Decimal(0)
const isRegistered = (gstin: string | null | undefined) => (gstin ?? '').length === 15
/** Expense category that records tax paid to the government; it reduces GST owed, not profit. */
export const GST_PAYMENT_CATEGORY = 'GST payment'

const SALES_FAMILY = [...STOCK_FAMILIES.invoice, ...STOCK_FAMILIES.creditNote]
const PURCHASE_FAMILY = [...STOCK_FAMILIES.purchase, ...STOCK_FAMILIES.debitNote]

// ─── Shared building blocks ──────────────────────────────────────────────────

/** Sum of stock-ledger values dated before `before` (the inventory at that moment), optionally filtered. */
async function ledgerValue(
  businessId: string,
  range: { gte?: Date; lt: Date },
  where: Record<string, unknown> = {},
): Promise<Decimal> {
  const r = await prisma.stockLedger.aggregate({
    where: { businessId, date: range, ...where },
    _sum: { valueDelta: true },
  })
  return dec(r._sum.valueDelta)
}

interface TaxTotals { sub: Decimal; tax: Decimal; total: Decimal }
const taxTotals = (a: { _sum: { subTotal: unknown; cgstAmt: unknown; sgstAmt: unknown; igstAmt: unknown; total: unknown } }): TaxTotals => ({
  sub: dec(a._sum.subTotal as never),
  tax: dec(a._sum.cgstAmt as never).plus(dec(a._sum.sgstAmt as never)).plus(dec(a._sum.igstAmt as never)),
  total: dec(a._sum.total as never),
})
const SUMS = { subTotal: true, cgstAmt: true, sgstAmt: true, igstAmt: true, total: true } as const

/**
 * GST on purchases and debit notes that cannot be claimed (the supplier is not GST-registered and
 * the bill is not reverse charge), and the GST that can. Registered = has a 15-character GSTIN,
 * the same rule GSTR-3B uses.
 */
async function inputTax(businessId: string, range: { gte?: Date; lt: Date }) {
  const [purchases, debitNotes] = await Promise.all([
    prisma.purchase.findMany({
      where: { businessId, status: { not: 'CANCELLED' }, date: range },
      select: { cgstAmt: true, sgstAmt: true, igstAmt: true, reverseCharge: true, party: { select: { gstin: true } } },
    }),
    prisma.debitNote.findMany({
      where: { businessId, date: range },
      select: { cgstAmt: true, sgstAmt: true, igstAmt: true, party: { select: { gstin: true } } },
    }),
  ])
  const tax = (r: { cgstAmt: unknown; sgstAmt: unknown; igstAmt: unknown }) =>
    dec(r.cgstAmt as never).plus(dec(r.sgstAmt as never)).plus(dec(r.igstAmt as never))
  let eligible = ZERO
  let ineligible = ZERO
  for (const p of purchases) {
    if (p.reverseCharge || isRegistered(p.party.gstin)) eligible = eligible.plus(tax(p))
    else ineligible = ineligible.plus(tax(p))
  }
  for (const d of debitNotes) {
    if (isRegistered(d.party.gstin)) eligible = eligible.minus(tax(d))
    else ineligible = ineligible.minus(tax(d))
  }
  return { eligible, ineligible }
}

// ─── P&L ────────────────────────────────────────────────────────────────────

export interface ExpenseByCategory {
  category: string
  amount: Decimal
}

export interface ProfitAndLoss {
  from: Date
  to: Date
  // Revenue (ex-GST)
  grossRevenue: Decimal
  salesReturns: Decimal
  netRevenue: Decimal
  // Cost of goods sold, worked out from the stock ledger
  openingStock: Decimal
  purchases: Decimal // purchases less debit notes, at their taxable value
  newOpeningStock: Decimal // opening stock entered for items added during the period
  stockCorrections: Decimal // count corrections: negative is a loss
  closingStock: Decimal
  costOfGoodsSold: Decimal
  grossProfit: Decimal
  // Running costs
  expensesByCategory: ExpenseByCategory[]
  totalExpenses: Decimal
  loanInterest: Decimal
  ineligibleGst: Decimal // GST paid on bills it cannot be claimed on
  roundOff: Decimal // net rounding on invoices and bills (positive is a gain)
  netProfit: Decimal
}

export async function profitAndLoss(businessId: string, from: Date, to: Date): Promise<ProfitAndLoss> {
  const range = { gte: from, lt: to }

  const [
    inv, cn, pur, dn, expenseGroups, interest, input,
    openingStock, closingStock, purchasesNet, salesCost, newOpening, corrections,
  ] = await Promise.all([
    prisma.invoice.aggregate({ where: { businessId, date: range, status: { not: 'CANCELLED' } }, _sum: SUMS }),
    prisma.creditNote.aggregate({ where: { businessId, date: range }, _sum: SUMS }),
    prisma.purchase.aggregate({ where: { businessId, date: range, status: { not: 'CANCELLED' } }, _sum: SUMS }),
    prisma.debitNote.aggregate({ where: { businessId, date: range }, _sum: SUMS }),
    prisma.expense.groupBy({
      by: ['category'],
      where: { businessId, date: range, NOT: { category: { equals: GST_PAYMENT_CATEGORY, mode: 'insensitive' } } },
      _sum: { amount: true, gstAmt: true },
    }),
    prisma.loanPayment.aggregate({
      where: { loan: { businessId }, type: 'INTEREST', date: range },
      _sum: { amount: true },
    }),
    inputTax(businessId, range),
    ledgerValue(businessId, { lt: from }),
    ledgerValue(businessId, { lt: to }),
    ledgerValue(businessId, range, { refType: { in: PURCHASE_FAMILY } }),
    ledgerValue(businessId, range, { refType: { in: SALES_FAMILY } }),
    ledgerValue(businessId, range, { reason: 'OPENING' }),
    ledgerValue(businessId, range, {
      reason: { not: 'OPENING' },
      refType: { notIn: [...SALES_FAMILY, ...PURCHASE_FAMILY] },
    }),
  ])

  const i = taxTotals(inv), c = taxTotals(cn), p = taxTotals(pur), d = taxTotals(dn)

  const grossRevenue = i.sub
  const salesReturns = c.sub
  const netRevenue = grossRevenue.minus(salesReturns)

  // Sales are stored as negative ledger values, so the cost of goods sold is their negation.
  const costOfGoodsSold = salesCost.negated()
  const grossProfit = netRevenue.minus(costOfGoodsSold)

  const expensesByCategory: ExpenseByCategory[] = expenseGroups
    .map((g) => ({ category: g.category, amount: dec(g._sum.amount).minus(dec(g._sum.gstAmt)) }))
    .sort((a, b) => b.amount.comparedTo(a.amount))
  const totalExpenses = expensesByCategory.reduce((acc, e) => acc.plus(e.amount), ZERO)

  const loanInterest = dec(interest._sum.amount)
  const ineligibleGst = input.ineligible

  // Rounding: what the customer was billed beyond taxable value + tax, net of the same on bills
  const salesRound = i.total.minus(i.sub).minus(i.tax).minus(c.total.minus(c.sub).minus(c.tax))
  const purchaseRound = p.total.minus(p.sub).minus(p.tax).minus(d.total.minus(d.sub).minus(d.tax))
  const roundOff = salesRound.minus(purchaseRound)

  const netProfit = grossProfit
    .plus(corrections)
    .minus(totalExpenses)
    .minus(loanInterest)
    .minus(ineligibleGst)
    .plus(roundOff)

  return {
    from, to,
    grossRevenue: money(grossRevenue),
    salesReturns: money(salesReturns),
    netRevenue: money(netRevenue),
    openingStock: money(openingStock),
    purchases: money(purchasesNet),
    newOpeningStock: money(newOpening),
    stockCorrections: money(corrections),
    closingStock: money(closingStock),
    costOfGoodsSold: money(costOfGoodsSold),
    grossProfit: money(grossProfit),
    expensesByCategory: expensesByCategory.map((e) => ({ ...e, amount: money(e.amount) })),
    totalExpenses: money(totalExpenses),
    loanInterest: money(loanInterest),
    ineligibleGst: money(ineligibleGst),
    roundOff: money(roundOff),
    netProfit: money(netProfit),
  }
}

// ─── Balance Sheet ───────────────────────────────────────────────────────────

export interface BalanceSheet {
  asOf: Date
  // Assets
  cash: Decimal
  bank: Decimal
  chequesInHand: Decimal
  accountsReceivable: Decimal
  inventoryValue: Decimal
  supplierAdvances: Decimal
  gstInputCredit: Decimal // shown only when input credit exceeds the GST owed
  totalAssets: Decimal
  // Liabilities
  accountsPayable: Decimal
  customerAdvances: Decimal
  loansOutstanding: Decimal
  gstPayable: Decimal
  totalLiabilities: Decimal
  // Equity
  capital: Decimal
  retainedEarnings: Decimal
  totalEquity: Decimal
  // Integrity: assets must equal liabilities + equity
  difference: Decimal
  balanced: boolean
  accounts: AccountBalance[]
}

/**
 * Everything the business owns and owes as of the start of `asOf`.
 *
 * Capital is the opening position (account balances, opening stock, what customers owed and what
 * the business owed suppliers when the books began). Retained earnings is every profit since. If
 * each rupee was recorded once and consistently the two sides are equal; `difference` shows any gap.
 */
export async function balanceSheet(businessId: string, asOf: Date): Promise<BalanceSheet> {
  const before = { lt: asOf }

  const [
    summary, parties,
    invByParty, cnByParty, payByParty, purByParty, dnByParty, ppByParty,
    inv, cn, expenseGst, gstPayments,
    loans, loanPayments, input,
    inventory, openingStockAll, pl,
  ] = await Promise.all([
    accountBalances(businessId, asOf),
    prisma.party.findMany({ where: { businessId }, select: { id: true, type: true, openingBalance: true } }),
    prisma.invoice.groupBy({ by: ['partyId'], where: { businessId, date: before, status: { not: 'CANCELLED' } }, _sum: { total: true } }),
    prisma.creditNote.groupBy({ by: ['partyId'], where: { businessId, date: before }, _sum: { total: true } }),
    prisma.payment.groupBy({ by: ['partyId'], where: { businessId, date: before }, _sum: { amount: true } }),
    prisma.purchase.groupBy({ by: ['partyId'], where: { businessId, date: before, status: { not: 'CANCELLED' } }, _sum: { total: true } }),
    prisma.debitNote.groupBy({ by: ['partyId'], where: { businessId, date: before }, _sum: { total: true } }),
    prisma.purchasePayment.groupBy({ by: ['partyId'], where: { businessId, date: before }, _sum: { amount: true } }),
    prisma.invoice.aggregate({ where: { businessId, date: before, status: { not: 'CANCELLED' } }, _sum: SUMS }),
    prisma.creditNote.aggregate({ where: { businessId, date: before }, _sum: SUMS }),
    prisma.expense.aggregate({
      where: { businessId, date: before, NOT: { category: { equals: GST_PAYMENT_CATEGORY, mode: 'insensitive' } } },
      _sum: { gstAmt: true },
    }),
    prisma.expense.aggregate({
      where: { businessId, date: before, category: { equals: GST_PAYMENT_CATEGORY, mode: 'insensitive' } },
      _sum: { amount: true },
    }),
    prisma.loan.findMany({ where: { businessId, disbursalDate: before }, select: { principalAmt: true } }),
    prisma.loanPayment.aggregate({
      where: { loan: { businessId, disbursalDate: before }, date: before, type: { not: 'INTEREST' } },
      _sum: { amount: true },
    }),
    inputTax(businessId, before),
    ledgerValue(businessId, before),
    ledgerValue(businessId, before, { reason: 'OPENING' }),
    profitAndLoss(businessId, new Date(Date.UTC(1970, 0, 1)), asOf),
  ])

  // Customers: opening + billed - credit notes - money received, per customer. A positive balance
  // is owed to us; a negative one is an advance we hold. Walk-in sales (no party) are one bucket.
  const sumBy = (rows: { partyId: string | null; _sum: Record<string, unknown> }[], key: string) => {
    const m = new Map<string | null, Decimal>()
    for (const r of rows) m.set(r.partyId, dec(r._sum[key] as never))
    return m
  }
  const mInv = sumBy(invByParty, 'total'), mCn = sumBy(cnByParty, 'total'), mPay = sumBy(payByParty, 'amount')
  const mPur = sumBy(purByParty, 'total'), mDn = sumBy(dnByParty, 'total'), mPp = sumBy(ppByParty, 'amount')
  const get = (m: Map<string | null, Decimal>, k: string | null) => m.get(k) ?? ZERO

  let receivable = ZERO, customerAdvances = ZERO, payable = ZERO, supplierAdvances = ZERO
  let customerOpening = ZERO, supplierOpening = ZERO
  const addCustomer = (net: Decimal) => {
    if (net.greaterThan(0)) receivable = receivable.plus(net)
    else customerAdvances = customerAdvances.minus(net)
  }
  const addSupplier = (net: Decimal) => {
    if (net.greaterThan(0)) payable = payable.plus(net)
    else supplierAdvances = supplierAdvances.minus(net)
  }
  for (const party of parties) {
    const opening = dec(party.openingBalance)
    if (party.type === 'SUPPLIER') supplierOpening = supplierOpening.plus(opening)
    else customerOpening = customerOpening.plus(opening)
    addCustomer((party.type === 'SUPPLIER' ? ZERO : opening).plus(get(mInv, party.id)).minus(get(mCn, party.id)).minus(get(mPay, party.id)))
    if (party.type === 'SUPPLIER' || get(mPur, party.id).greaterThan(0) || get(mPp, party.id).greaterThan(0) || get(mDn, party.id).greaterThan(0)) {
      addSupplier((party.type === 'SUPPLIER' ? opening : ZERO).plus(get(mPur, party.id)).minus(get(mDn, party.id)).minus(get(mPp, party.id)))
    }
  }
  addCustomer(get(mInv, null).minus(get(mPay, null)))

  // Loans: borrowed less what has been repaid (interest is a cost, not a repayment)
  const loansOutstanding = loans.reduce((s, l) => s.plus(dec(l.principalAmt)), ZERO).minus(dec(loanPayments._sum.amount))

  // GST: tax charged on sales less returns, less input credit and tax already paid in
  const i = taxTotals(inv), c = taxTotals(cn)
  const gstNet = i.tax.minus(c.tax).minus(input.eligible).minus(dec(expenseGst._sum.gstAmt)).minus(dec(gstPayments._sum.amount))
  const gstPayable = gstNet.greaterThan(0) ? gstNet : ZERO
  const gstInputCredit = gstNet.lessThan(0) ? gstNet.negated() : ZERO

  const totalAssets = summary.cash.plus(summary.bank).plus(summary.chequesInHand).plus(receivable)
    .plus(inventory).plus(supplierAdvances).plus(gstInputCredit)
  const totalLiabilities = payable.plus(customerAdvances).plus(loansOutstanding).plus(gstPayable)

  const accountOpenings = summary.accounts.reduce((s, a) => s.plus(a.opening), ZERO)
  const capital = accountOpenings.plus(customerOpening).plus(openingStockAll).minus(supplierOpening)
  const retainedEarnings = pl.netProfit
  const totalEquity = capital.plus(retainedEarnings)

  const difference = totalAssets.minus(totalLiabilities).minus(totalEquity)

  return {
    asOf,
    cash: money(summary.cash), bank: money(summary.bank), chequesInHand: money(summary.chequesInHand),
    accountsReceivable: money(receivable), inventoryValue: money(inventory),
    supplierAdvances: money(supplierAdvances), gstInputCredit: money(gstInputCredit), totalAssets: money(totalAssets),
    accountsPayable: money(payable), customerAdvances: money(customerAdvances),
    loansOutstanding: money(loansOutstanding), gstPayable: money(gstPayable), totalLiabilities: money(totalLiabilities),
    capital: money(capital), retainedEarnings: money(retainedEarnings), totalEquity: money(totalEquity),
    difference: money(difference),
    balanced: difference.abs().lessThan(0.5),
    accounts: summary.accounts,
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** Returns the start of the Indian financial year (Apr 1) containing the given date. */
export function indianFYStart(date: Date): Date {
  const y = date.getUTCFullYear()
  const m = date.getUTCMonth() // 0-indexed
  // FY starts Apr 1 = month 3
  const fyYear = m >= 3 ? y : y - 1
  return new Date(Date.UTC(fyYear, 3, 1))
}

/** Returns the end (exclusive) of the Indian financial year containing the given date. */
export function indianFYEnd(date: Date): Date {
  const start = indianFYStart(date)
  return new Date(Date.UTC(start.getUTCFullYear() + 1, 3, 1))
}

/** "FY 2024–25" label for a given date. */
export function fyLabel(date: Date): string {
  const start = indianFYStart(date)
  const startYear = start.getUTCFullYear()
  return `FY ${startYear}–${String(startYear + 1).slice(2)}`
}
