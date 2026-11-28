import Decimal from 'decimal.js'
import type { Prisma, PaymentMode, AccountType } from '@prisma/client'
import { prisma } from './db'

type Client = Prisma.TransactionClient | typeof prisma

const dec = (v: { toString(): string } | null | undefined) => new Decimal(v == null ? 0 : v.toString())

/**
 * The account a payment, expense or loan flow posts to. If the user chose one it must belong to
 * the business; otherwise cash payments go to the Cash account and everything else (UPI, bank
 * transfer, cheque, other) to the oldest bank account. A "Cash" or "Bank" account is created on
 * first use, so a business never has to set accounts up before it can record money.
 */
export async function accountForMode(
  client: Client,
  businessId: string,
  mode: PaymentMode,
  explicitId?: string | null,
): Promise<string> {
  if (explicitId) {
    const own = await client.moneyAccount.findFirst({ where: { id: explicitId, businessId }, select: { id: true } })
    if (own) return own.id
  }
  const type: AccountType = mode === 'CASH' ? 'CASH' : 'BANK'
  const existing = await client.moneyAccount.findFirst({
    where: { businessId, type },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  })
  if (existing) return existing.id
  const created = await client.moneyAccount.upsert({
    where: { businessId_name: { businessId, name: type === 'CASH' ? 'Cash' : 'Bank' } },
    update: {},
    create: { businessId, name: type === 'CASH' ? 'Cash' : 'Bank', type },
    select: { id: true },
  })
  return created.id
}

/** Fields to store on a new customer payment: its account, and a cheque's starting status. */
export async function paymentPosting(
  client: Client,
  businessId: string,
  mode: PaymentMode,
  explicitAccountId?: string | null,
) {
  return {
    accountId: await accountForMode(client, businessId, mode, explicitAccountId),
    chequeStatus: mode === 'CHEQUE' ? ('RECEIVED' as const) : null,
  }
}

/**
 * A customer payment is money in the account unless it is a cheque that has not cleared yet:
 * until then it sits under "cheques in hand".
 */
export const IN_THE_ACCOUNT: Prisma.PaymentWhereInput = {
  OR: [{ mode: { not: 'CHEQUE' } }, { chequeStatus: 'CLEARED' }],
}

export interface AccountBalance {
  id: string
  name: string
  type: AccountType
  opening: Decimal
  received: Decimal // customer payments and loan money in
  paid: Decimal // supplier payments, expenses and loan repayments out
  transfersIn: Decimal
  transfersOut: Decimal
  balance: Decimal
}

export interface AccountSummary {
  accounts: AccountBalance[]
  /** Cheques received or deposited but not yet cleared. */
  chequesInHand: Decimal
  cash: Decimal
  bank: Decimal
}

/** Balance of every account as of the start of `asOf` (default: now), counting only cleared money. */
export async function accountBalances(businessId: string, asOf?: Date): Promise<AccountSummary> {
  const before = asOf ? { lt: asOf } : undefined
  const dateWhere = before ? { date: before } : {}

  const [accounts, rec, loansIn, paidPurchases, paidExpenses, paidLoans, tIn, tOut, cheques] = await Promise.all([
    prisma.moneyAccount.findMany({ where: { businessId }, orderBy: [{ type: 'asc' }, { createdAt: 'asc' }] }),
    prisma.payment.groupBy({ by: ['accountId'], where: { businessId, ...dateWhere, ...IN_THE_ACCOUNT }, _sum: { amount: true } }),
    prisma.loan.groupBy({ by: ['accountId'], where: { businessId, ...(before ? { disbursalDate: before } : {}) }, _sum: { principalAmt: true } }),
    prisma.purchasePayment.groupBy({ by: ['accountId'], where: { businessId, ...dateWhere }, _sum: { amount: true } }),
    prisma.expense.groupBy({ by: ['accountId'], where: { businessId, ...dateWhere }, _sum: { amount: true } }),
    prisma.loanPayment.groupBy({ by: ['accountId'], where: { loan: { businessId }, ...dateWhere }, _sum: { amount: true } }),
    prisma.accountTransfer.groupBy({ by: ['toAccountId'], where: { businessId, ...dateWhere }, _sum: { amount: true } }),
    prisma.accountTransfer.groupBy({ by: ['fromAccountId'], where: { businessId, ...dateWhere }, _sum: { amount: true } }),
    prisma.payment.aggregate({
      where: { businessId, ...dateWhere, mode: 'CHEQUE', chequeStatus: { in: ['RECEIVED', 'DEPOSITED'] } },
      _sum: { amount: true },
    }),
  ])

  const sum = (rows: { accountId?: string | null; toAccountId?: string; fromAccountId?: string; _sum: Record<string, unknown> }[], key: string) => {
    const m = new Map<string, Decimal>()
    for (const r of rows) {
      const id = (r.accountId ?? r.toAccountId ?? r.fromAccountId) as string | null
      if (!id) continue
      m.set(id, (m.get(id) ?? new Decimal(0)).plus(dec(r._sum[key] as never)))
    }
    return m
  }
  const mRec = sum(rec, 'amount')
  const mLoan = sum(loansIn, 'principalAmt')
  const mPur = sum(paidPurchases, 'amount')
  const mExp = sum(paidExpenses, 'amount')
  const mLoanPay = sum(paidLoans, 'amount')
  const mIn = sum(tIn, 'amount')
  const mOut = sum(tOut, 'amount')
  const get = (m: Map<string, Decimal>, id: string) => m.get(id) ?? new Decimal(0)

  const rows: AccountBalance[] = accounts.map((a) => {
    const received = get(mRec, a.id).plus(get(mLoan, a.id))
    const paid = get(mPur, a.id).plus(get(mExp, a.id)).plus(get(mLoanPay, a.id))
    const transfersIn = get(mIn, a.id)
    const transfersOut = get(mOut, a.id)
    const opening = dec(a.openingBalance)
    return {
      id: a.id,
      name: a.name,
      type: a.type,
      opening,
      received,
      paid,
      transfersIn,
      transfersOut,
      balance: opening.plus(received).minus(paid).plus(transfersIn).minus(transfersOut),
    }
  })

  const total = (t: AccountType) =>
    rows.filter((r) => r.type === t).reduce((s, r) => s.plus(r.balance), new Decimal(0))
  return { accounts: rows, chequesInHand: dec(cheques._sum.amount), cash: total('CASH'), bank: total('BANK') }
}

export interface LedgerRow {
  date: Date
  kind: string
  particulars: string
  received: Decimal
  paid: Decimal
}

/** Every movement in one account between two dates, oldest first, with the balance before it. */
export async function accountLedger(businessId: string, accountId: string, from: Date, to: Date) {
  const range = { gte: from, lt: to }

  const [account, openingSummary, rec, loans, pur, exp, loanPay, tIn, tOut] = await Promise.all([
    prisma.moneyAccount.findFirst({ where: { id: accountId, businessId } }),
    accountBalances(businessId, from),
    prisma.payment.findMany({ where: { businessId, accountId, date: range, ...IN_THE_ACCOUNT }, include: { party: { select: { name: true } } } }),
    prisma.loan.findMany({ where: { businessId, accountId, disbursalDate: range } }),
    prisma.purchasePayment.findMany({ where: { businessId, accountId, date: range }, include: { party: { select: { name: true } } } }),
    prisma.expense.findMany({ where: { businessId, accountId, date: range } }),
    prisma.loanPayment.findMany({ where: { accountId, loan: { businessId }, date: range }, include: { loan: { select: { lenderName: true } } } }),
    prisma.accountTransfer.findMany({ where: { businessId, toAccountId: accountId, date: range }, include: { fromAccount: { select: { name: true } } } }),
    prisma.accountTransfer.findMany({ where: { businessId, fromAccountId: accountId, date: range }, include: { toAccount: { select: { name: true } } } }),
  ])
  if (!account) return null

  const zero = new Decimal(0)
  const rows: LedgerRow[] = [
    ...rec.map((p) => ({ date: p.date, kind: 'Money in', particulars: p.party?.name ?? 'Walk-in customer', received: dec(p.amount), paid: zero })),
    ...loans.map((l) => ({ date: l.disbursalDate, kind: 'Loan received', particulars: l.lenderName, received: dec(l.principalAmt), paid: zero })),
    ...tIn.map((t) => ({ date: t.date, kind: 'Transfer in', particulars: `From ${t.fromAccount.name}`, received: dec(t.amount), paid: zero })),
    ...pur.map((p) => ({ date: p.date, kind: 'Money out', particulars: p.party.name, received: zero, paid: dec(p.amount) })),
    ...exp.map((e) => ({ date: e.date, kind: 'Expense', particulars: e.category + (e.note ? ` — ${e.note}` : ''), received: zero, paid: dec(e.amount) })),
    ...loanPay.map((l) => ({ date: l.date, kind: 'Loan repayment', particulars: l.loan.lenderName, received: zero, paid: dec(l.amount) })),
    ...tOut.map((t) => ({ date: t.date, kind: 'Transfer out', particulars: `To ${t.toAccount.name}`, received: zero, paid: dec(t.amount) })),
  ].sort((a, b) => a.date.getTime() - b.date.getTime())

  const opening = openingSummary.accounts.find((a) => a.id === accountId)?.balance ?? zero
  return { account, opening, rows }
}

/** Id and name of each account, for the "Account" choice on payment and expense forms. */
export async function accountOptions(businessId: string): Promise<{ id: string; name: string }[]> {
  return prisma.moneyAccount.findMany({
    where: { businessId },
    orderBy: [{ type: 'asc' }, { createdAt: 'asc' }],
    select: { id: true, name: true },
  })
}
