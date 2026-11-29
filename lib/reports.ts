import type Decimal from 'decimal.js'
import type { AccountBalance } from './accounts'

// The books are read from the general ledger (lib/ledger.ts); this module holds the report shapes and
// the Indian financial year helpers.
export { GST_PAYMENT_CATEGORY } from './ledger'
export { ledgerProfitAndLoss as profitAndLoss, ledgerBalanceSheet as balanceSheet } from './ledger-reports'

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
  otherPurchaseCosts: Decimal // purchase lines that were not stock items: a cost of the period
  otherIncome: Decimal // interest, commission and the like
  otherIncomeByCategory: ExpenseByCategory[]
  discountReceived: Decimal // knocked off supplier payments
  badDebts: Decimal // customer dues written off
  depreciation: Decimal
  roundOff: Decimal // net rounding on invoices and bills (positive is a gain)
  netProfit: Decimal
}

export interface BalanceSheet {
  asOf: Date
  // Assets
  cash: Decimal
  bank: Decimal
  chequesInHand: Decimal
  accountsReceivable: Decimal
  inventoryValue: Decimal
  fixedAssets: Decimal // at cost, less depreciation so far
  supplierAdvances: Decimal
  gstInputCredit: Decimal // shown only when input credit exceeds the GST owed
  totalAssets: Decimal
  // Liabilities
  accountsPayable: Decimal
  customerAdvances: Decimal
  chequesIssued: Decimal // cheques given to suppliers that have not cleared
  loansOutstanding: Decimal
  gstPayable: Decimal
  totalLiabilities: Decimal
  // Equity
  capital: Decimal
  drawings: Decimal // taken out by the owner
  retainedEarnings: Decimal
  totalEquity: Decimal
  // Integrity: assets must equal liabilities + equity
  difference: Decimal
  balanced: boolean
  accounts: AccountBalance[]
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
