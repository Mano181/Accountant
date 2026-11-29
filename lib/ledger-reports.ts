import Decimal from 'decimal.js'
import { prisma } from './db'
import { money as roundMoney } from './gst'
import { accountBalances } from './accounts'
import { ACCT, EPOCH } from './ledger'
import type { BalanceSheet, ProfitAndLoss } from './reports'

const dec = (v: { toString(): string } | null | undefined) => new Decimal(v == null ? 0 : v.toString())
const ZERO = new Decimal(0)
/** Rounded to the paisa, and never a negative zero (a negated empty balance). */
const money = (d: Decimal) => (d.isZero() ? ZERO : roundMoney(d))
const FAR_FUTURE = new Date(Date.UTC(9999, 0, 1))

// ─── Aggregation ─────────────────────────────────────────────────────────────

export interface AccountSum {
  key: string
  name: string
  group: 'ASSET' | 'LIABILITY' | 'EQUITY' | 'INCOME' | 'EXPENSE'
  debit: Decimal
  credit: Decimal
}

/** Debit and credit totals per account for entries dated in [from, to). */
async function accountSums(businessId: string, from: Date, to: Date): Promise<AccountSum[]> {
  const rows = await prisma.$queryRaw<{ key: string; name: string; group: AccountSum['group']; debit: string; credit: string }[]>`
    SELECT a."key", a."name", a."group"::text AS "group",
           COALESCE(SUM(l."debit"), 0)::text AS debit, COALESCE(SUM(l."credit"), 0)::text AS credit
    FROM "JournalLine" l
    JOIN "JournalEntry" e ON e."id" = l."entryId"
    JOIN "LedgerAccount" a ON a."id" = l."accountId"
    WHERE e."businessId" = ${businessId} AND e."date" >= ${from} AND e."date" < ${to}
    GROUP BY a."key", a."name", a."group"
    ORDER BY a."key"`
  return rows.map((r) => ({ ...r, debit: dec(r.debit), credit: dec(r.credit) }))
}

/** Same totals, split by the kind of source that posted them. */
async function sumsBySource(businessId: string, from: Date, to: Date, keys: string[]) {
  const rows = await prisma.$queryRaw<{ key: string; sourceType: string; debit: string; credit: string }[]>`
    SELECT a."key", e."sourceType", COALESCE(SUM(l."debit"), 0)::text AS debit, COALESCE(SUM(l."credit"), 0)::text AS credit
    FROM "JournalLine" l
    JOIN "JournalEntry" e ON e."id" = l."entryId"
    JOIN "LedgerAccount" a ON a."id" = l."accountId"
    WHERE e."businessId" = ${businessId} AND e."date" >= ${from} AND e."date" < ${to} AND a."key" = ANY(${keys})
    GROUP BY a."key", e."sourceType"`
  return rows.map((r) => ({ key: r.key, sourceType: r.sourceType, net: dec(r.debit).minus(dec(r.credit)) }))
}

const byKey = (sums: AccountSum[]) => new Map(sums.map((s) => [s.key, s]))
/** Debit minus credit: the balance of an account that normally carries a debit. */
const drBal = (m: Map<string, AccountSum>, key: string) => {
  const s = m.get(key)
  return s ? s.debit.minus(s.credit) : ZERO
}
const crBal = (m: Map<string, AccountSum>, key: string) => drBal(m, key).negated()

// ─── Trial balance and ledgers ───────────────────────────────────────────────

export interface TrialBalanceRow extends AccountSum {
  /** Debit minus credit; positive is a debit balance. */
  balance: Decimal
}

/** Every account's totals for entries dated before `asOf`. Debits and credits always match. */
export async function trialBalance(businessId: string, asOf: Date): Promise<{ rows: TrialBalanceRow[]; debit: Decimal; credit: Decimal }> {
  const sums = await accountSums(businessId, EPOCH, asOf)
  const rows = sums.map((s) => ({ ...s, balance: s.debit.minus(s.credit) }))
  return {
    rows,
    debit: rows.reduce((t, r) => t.plus(r.debit), ZERO),
    credit: rows.reduce((t, r) => t.plus(r.credit), ZERO),
  }
}

export interface LedgerLine {
  date: Date
  narration: string | null
  sourceType: string
  sourceId: string
  partyId: string | null
  debit: Decimal
  credit: Decimal
  /** Running debit-minus-credit balance after this line, from the start of the books. */
  balance: Decimal
}

/** Every line posted to one account, oldest first, with a running balance. Optionally for one party. */
export async function accountLedger(businessId: string, key: string, opts: { partyId?: string } = {}): Promise<LedgerLine[]> {
  const lines = await prisma.journalLine.findMany({
    where: { account: { businessId, key }, ...(opts.partyId ? { partyId: opts.partyId } : {}) },
    include: { entry: { select: { date: true, narration: true, sourceType: true, sourceId: true, createdAt: true } } },
  })
  lines.sort((a, b) => a.entry.date.getTime() - b.entry.date.getTime() || a.entry.createdAt.getTime() - b.entry.createdAt.getTime())
  let running = ZERO
  return lines.map((l) => {
    const debit = dec(l.debit), credit = dec(l.credit)
    running = running.plus(debit).minus(credit)
    return {
      date: l.entry.date,
      narration: l.entry.narration,
      sourceType: l.entry.sourceType,
      sourceId: l.entry.sourceId,
      partyId: l.partyId,
      debit,
      credit,
      balance: running,
    }
  })
}

/** What each party owes (positive) or is owed (negative) on one account, before `asOf`. */
export async function partyBalances(businessId: string, key: 'DEBTORS' | 'CREDITORS', asOf: Date = FAR_FUTURE): Promise<Map<string | null, Decimal>> {
  const rows = await prisma.$queryRaw<{ partyId: string | null; net: string }[]>`
    SELECT l."partyId", (SUM(l."debit") - SUM(l."credit"))::text AS net
    FROM "JournalLine" l
    JOIN "JournalEntry" e ON e."id" = l."entryId"
    JOIN "LedgerAccount" a ON a."id" = l."accountId"
    WHERE e."businessId" = ${businessId} AND e."date" < ${asOf} AND a."key" = ${key}
    GROUP BY l."partyId"`
  // Creditors carry a credit balance: report what we owe as positive
  return new Map(rows.map((r) => [r.partyId, key === 'CREDITORS' ? dec(r.net).negated() : dec(r.net)]))
}

// ─── Profit and loss ─────────────────────────────────────────────────────────

export async function ledgerProfitAndLoss(businessId: string, from: Date, to: Date): Promise<ProfitAndLoss> {
  const [inRange, before, beforeEnd, stockParts] = await Promise.all([
    accountSums(businessId, from, to),
    accountSums(businessId, EPOCH, from),
    accountSums(businessId, EPOCH, to),
    sumsBySource(businessId, from, to, [ACCT.STOCK.key, ACCT.CAPITAL.key]),
  ])
  const m = byKey(inRange)

  const grossRevenue = crBal(m, ACCT.SALES.key)
  const salesReturns = drBal(m, ACCT.SALES_RETURNS.key)
  const netRevenue = grossRevenue.minus(salesReturns)
  const costOfGoodsSold = drBal(m, ACCT.COGS.key)
  const grossProfit = netRevenue.minus(costOfGoodsSold)

  const expensesByCategory = inRange
    .filter((s) => s.key.startsWith('EXP:'))
    .map((s) => ({ category: s.name, amount: s.debit.minus(s.credit) }))
    .filter((e) => !e.amount.isZero())
    .sort((a, b) => b.amount.comparedTo(a.amount))
  const totalExpenses = expensesByCategory.reduce((t, e) => t.plus(e.amount), ZERO)

  const loanInterest = drBal(m, ACCT.LOAN_INTEREST.key)
  const ineligibleGst = drBal(m, ACCT.INELIGIBLE_GST.key)
  const roundOff = crBal(m, ACCT.ROUND_OFF.key) // a credit is a gain
  const stockCorrections = crBal(m, ACCT.STOCK_CORRECTION.key) // a credit is a gain
  const otherPurchaseCosts = drBal(m, ACCT.PURCHASE_EXPENSE.key)

  const purchases = stockParts
    .filter((p) => p.key === ACCT.STOCK.key && (p.sourceType === 'PURCHASE' || p.sourceType === 'DEBIT_NOTE'))
    .reduce((t, p) => t.plus(p.net), ZERO)
  const newOpeningStock = stockParts
    .filter((p) => p.key === ACCT.CAPITAL.key && p.sourceType === 'STOCK_MOVE')
    .reduce((t, p) => t.minus(p.net), ZERO)

  const netProfit = grossProfit
    .plus(stockCorrections)
    .minus(totalExpenses)
    .minus(loanInterest)
    .minus(ineligibleGst)
    .minus(otherPurchaseCosts)
    .plus(roundOff)

  // The same figure straight from the account groups: any account missed above shows up as a gap
  const direct = inRange
    .filter((s) => s.group === 'INCOME' || s.group === 'EXPENSE')
    .reduce((t, s) => t.plus(s.credit).minus(s.debit), ZERO)
  if (!direct.minus(netProfit).abs().lessThan(0.005)) {
    throw new Error(`Profit and loss is missing an account: itemised ${netProfit} but ledger says ${direct}`)
  }

  return {
    from, to,
    grossRevenue: money(grossRevenue),
    salesReturns: money(salesReturns),
    netRevenue: money(netRevenue),
    openingStock: money(drBal(byKey(before), ACCT.STOCK.key)),
    purchases: money(purchases),
    newOpeningStock: money(newOpeningStock),
    stockCorrections: money(stockCorrections),
    closingStock: money(drBal(byKey(beforeEnd), ACCT.STOCK.key)),
    costOfGoodsSold: money(costOfGoodsSold),
    grossProfit: money(grossProfit),
    expensesByCategory: expensesByCategory.map((e) => ({ ...e, amount: money(e.amount) })),
    totalExpenses: money(totalExpenses),
    loanInterest: money(loanInterest),
    ineligibleGst: money(ineligibleGst),
    otherPurchaseCosts: money(otherPurchaseCosts),
    roundOff: money(roundOff),
    netProfit: money(netProfit),
  }
}

// ─── Balance sheet ───────────────────────────────────────────────────────────

/**
 * Everything the business owns and owes as of the start of `asOf`, read from the ledger.
 * Capital is the opening position plus anything the owner put in; retained earnings is every
 * profit since. Because each entry balances, assets equal liabilities plus equity by construction;
 * `difference` is kept so a broken entry would still show.
 */
export async function ledgerBalanceSheet(businessId: string, asOf: Date): Promise<BalanceSheet> {
  const [sums, summary, debtors, creditors, moneyAccounts, pl] = await Promise.all([
    accountSums(businessId, EPOCH, asOf),
    accountBalances(businessId, asOf),
    partyBalances(businessId, 'DEBTORS', asOf),
    partyBalances(businessId, 'CREDITORS', asOf),
    prisma.moneyAccount.findMany({ where: { businessId }, select: { id: true, type: true } }),
    ledgerProfitAndLoss(businessId, EPOCH, asOf),
  ])
  const m = byKey(sums)

  let cash = ZERO, bank = ZERO
  const typeOf = new Map(moneyAccounts.map((a) => [a.id, a.type]))
  for (const s of sums) {
    if (!s.key.startsWith('MONEY:')) continue
    const bal = s.debit.minus(s.credit)
    if (typeOf.get(s.key.slice('MONEY:'.length)) === 'CASH') cash = cash.plus(bal)
    else bank = bank.plus(bal)
  }
  // Money that was never given an account is a data problem, but it is still money: show it, don't hide it
  bank = bank.plus(drBal(m, ACCT.UNASSIGNED.key))

  let receivable = ZERO, customerAdvances = ZERO, payable = ZERO, supplierAdvances = ZERO
  for (const net of debtors.values()) {
    if (net.greaterThan(0)) receivable = receivable.plus(net)
    else customerAdvances = customerAdvances.minus(net)
  }
  for (const net of creditors.values()) {
    if (net.greaterThan(0)) payable = payable.plus(net)
    else supplierAdvances = supplierAdvances.minus(net)
  }

  const chequesInHand = drBal(m, ACCT.CHEQUES.key)
  const inventory = drBal(m, ACCT.STOCK.key)
  const loansOutstanding = crBal(m, ACCT.LOANS.key)
  const gstNet = crBal(m, ACCT.GST_OUTPUT.key).minus(drBal(m, ACCT.GST_INPUT.key))
  const gstPayable = gstNet.greaterThan(0) ? gstNet : ZERO
  const gstInputCredit = gstNet.lessThan(0) ? gstNet.negated() : ZERO

  const totalAssets = cash.plus(bank).plus(chequesInHand).plus(receivable).plus(inventory).plus(supplierAdvances).plus(gstInputCredit)
  const totalLiabilities = payable.plus(customerAdvances).plus(loansOutstanding).plus(gstPayable)
  const capital = crBal(m, ACCT.CAPITAL.key)
  const retainedEarnings = pl.netProfit
  const totalEquity = capital.plus(retainedEarnings)
  const difference = totalAssets.minus(totalLiabilities).minus(totalEquity)

  return {
    asOf,
    cash: money(cash), bank: money(bank), chequesInHand: money(chequesInHand),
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
