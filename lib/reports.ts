import Decimal from 'decimal.js'
import { prisma } from './db'
import { money } from './gst'
import { partyOutstanding, totalPayable, totalLoanOutstanding } from './balances'

// ─── P&L ────────────────────────────────────────────────────────────────────

export interface ExpenseByCategory {
  category: string
  amount: Decimal
}

export interface ProfitAndLoss {
  from: Date
  to: Date
  // Revenue
  grossRevenue: Decimal        // sum of invoice.subTotal (ex-GST)
  salesReturns: Decimal        // sum of creditNote.subTotal
  netRevenue: Decimal
  // Cost of sales
  grossPurchases: Decimal      // sum of purchase.subTotal (ex-GST)
  purchaseReturns: Decimal     // sum of debitNote.subTotal
  netPurchases: Decimal
  grossProfit: Decimal
  // Expenses
  expensesByCategory: ExpenseByCategory[]
  totalExpenses: Decimal
  // Bottom line
  netProfit: Decimal
}

export async function profitAndLoss(
  businessId: string,
  from: Date,
  to: Date,
): Promise<ProfitAndLoss> {
  const dateFilter = { gte: from, lt: to }

  const [
    invoiceAgg,
    creditNoteAgg,
    purchaseAgg,
    debitNoteAgg,
    expenseGroups,
  ] = await Promise.all([
    prisma.invoice.aggregate({
      where: { businessId, date: dateFilter, status: { not: 'CANCELLED' } },
      _sum: { subTotal: true },
    }),
    prisma.creditNote.aggregate({
      where: { businessId, date: dateFilter },
      _sum: { subTotal: true },
    }),
    prisma.purchase.aggregate({
      where: { businessId, date: dateFilter, status: { not: 'CANCELLED' } },
      _sum: { subTotal: true },
    }),
    prisma.debitNote.aggregate({
      where: { businessId, date: dateFilter },
      _sum: { subTotal: true },
    }),
    prisma.expense.groupBy({
      by: ['category'],
      where: { businessId, date: dateFilter },
      _sum: { amount: true },
      orderBy: { _sum: { amount: 'desc' } },
    }),
  ])

  const grossRevenue = money(invoiceAgg._sum.subTotal ?? 0)
  const salesReturns = money(creditNoteAgg._sum.subTotal ?? 0)
  const netRevenue = money(grossRevenue.minus(salesReturns))

  const grossPurchases = money(purchaseAgg._sum.subTotal ?? 0)
  const purchaseReturns = money(debitNoteAgg._sum.subTotal ?? 0)
  const netPurchases = money(grossPurchases.minus(purchaseReturns))

  const grossProfit = money(netRevenue.minus(netPurchases))

  const expensesByCategory: ExpenseByCategory[] = expenseGroups.map((g) => ({
    category: g.category,
    amount: money(g._sum.amount ?? 0),
  }))
  const totalExpenses = expensesByCategory.reduce(
    (acc, e) => acc.plus(e.amount),
    new Decimal(0),
  )

  const netProfit = money(grossProfit.minus(totalExpenses))

  return {
    from,
    to,
    grossRevenue,
    salesReturns,
    netRevenue,
    grossPurchases,
    purchaseReturns,
    netPurchases,
    grossProfit,
    expensesByCategory,
    totalExpenses: money(totalExpenses),
    netProfit,
  }
}

// ─── Balance Sheet ───────────────────────────────────────────────────────────

export interface BalanceSheet {
  asOf: Date
  // Assets
  accountsReceivable: Decimal
  inventoryValue: Decimal
  advancePaymentsReceived: Decimal   // unallocated customer payments (they overpaid)
  totalAssets: Decimal
  // Liabilities
  accountsPayable: Decimal
  loansOutstanding: Decimal
  advancePaymentsMade: Decimal       // unallocated supplier payments (we overpaid)
  totalLiabilities: Decimal
  // Equity
  retainedEarnings: Decimal          // cumulative net profit since inception
  totalEquity: Decimal
  // Check: assets = liabilities + equity (approximately — opening balances may create a gap)
}

export async function balanceSheet(
  businessId: string,
  asOf: Date,
): Promise<BalanceSheet> {
  const dateFilter = { lt: asOf }

  const [
    customerBalances,
    payableNet,
    loans,
    stockValueResult,
    // Advance payments made (supplier overpayments / unallocated)
    ppTotalAgg,
    ppAllocAgg,
    // Cumulative P&L since inception (no date filter)
    invoiceAllAgg,
    creditNoteAllAgg,
    purchaseAllAgg,
    debitNoteAllAgg,
    expenseAllAgg,
  ] = await Promise.all([
    partyOutstanding(businessId, asOf),
    totalPayable(businessId, asOf),
    totalLoanOutstanding(businessId),
    prisma.$queryRaw<[{ stock_value: string | null }]>`
      SELECT SUM("stockQty"::numeric * "purchasePrice"::numeric)::text AS stock_value
      FROM "Item"
      WHERE "businessId" = ${businessId}
        AND "purchasePrice" IS NOT NULL
        AND "stockQty"::numeric > 0
    `,
    prisma.purchasePayment.aggregate({
      where: { businessId, date: dateFilter },
      _sum: { amount: true },
    }),
    prisma.purchasePaymentAllocation.aggregate({
      where: { payment: { businessId, date: dateFilter } },
      _sum: { amount: true },
    }),
    // Retained earnings components (up to asOf — point-in-time equity)
    prisma.invoice.aggregate({ where: { businessId, status: { not: 'CANCELLED' }, date: dateFilter }, _sum: { subTotal: true } }),
    prisma.creditNote.aggregate({ where: { businessId, date: dateFilter }, _sum: { subTotal: true } }),
    prisma.purchase.aggregate({ where: { businessId, status: { not: 'CANCELLED' }, date: dateFilter }, _sum: { subTotal: true } }),
    prisma.debitNote.aggregate({ where: { businessId, date: dateFilter }, _sum: { subTotal: true } }),
    prisma.expense.aggregate({ where: { businessId, date: dateFilter }, _sum: { amount: true } }),
  ])

  const inventoryValue = money(stockValueResult[0]?.stock_value ?? 0)

  // partyOutstanding already nets each customer's advances against what they owe, so:
  //  - customers with a positive balance are receivables,
  //  - customers with a negative balance are advances we hold (a liability).
  // Counting unallocated payments again would double count the advances.
  let receivable = new Decimal(0)
  let advancePaymentsReceived = new Decimal(0)
  for (const amt of customerBalances.values()) {
    if (amt.greaterThan(0)) receivable = receivable.plus(amt)
    else if (amt.lessThan(0)) advancePaymentsReceived = advancePaymentsReceived.minus(amt)
  }
  receivable = money(receivable)
  advancePaymentsReceived = money(advancePaymentsReceived)

  // Supplier advances are an asset. totalPayable nets them off, so add them back to show
  // payables gross; otherwise the same money would reduce liabilities and add to assets.
  const advancePaymentsMade = money(
    money(ppTotalAgg._sum.amount ?? 0).minus(money(ppAllocAgg._sum.amount ?? 0)),
  ).clampedTo(0, Infinity)
  const payable = money(payableNet.plus(advancePaymentsMade))

  const totalAssets = money(receivable.plus(inventoryValue).plus(advancePaymentsMade))
  const totalLiabilities = money(payable.plus(loans).plus(advancePaymentsReceived))

  // Cumulative net profit
  const allRevenue = money(invoiceAllAgg._sum.subTotal ?? 0).minus(money(creditNoteAllAgg._sum.subTotal ?? 0))
  const allCoS = money(purchaseAllAgg._sum.subTotal ?? 0).minus(money(debitNoteAllAgg._sum.subTotal ?? 0))
  const allExpenses = money(expenseAllAgg._sum.amount ?? 0)
  const retainedEarnings = money(allRevenue.minus(allCoS).minus(allExpenses))

  const totalEquity = retainedEarnings

  return {
    asOf,
    accountsReceivable: receivable,
    inventoryValue,
    advancePaymentsReceived,
    totalAssets,
    accountsPayable: payable,
    loansOutstanding: loans,
    advancePaymentsMade,
    totalLiabilities,
    retainedEarnings,
    totalEquity,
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
