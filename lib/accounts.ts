import Decimal from 'decimal.js'
import type { Prisma, PaymentMode, AccountType } from '@prisma/client'
import { prisma } from './db'
import { ACCT, moneyKey } from './ledger'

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

export interface AccountBalance {
  id: string
  name: string
  type: AccountType
  opening: Decimal
  received: Decimal // money in: customer payments, loans, capital and other income
  paid: Decimal // money out: supplier payments, expenses, loan repayments, drawings and asset purchases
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

const FAR_FUTURE = new Date(Date.UTC(9999, 0, 1))

/** Where an entry's source puts it in an account's story: opening, transfers, or money in and out. */
const SOURCE_LABEL: Record<string, string> = {
  PAYMENT: 'Money in',
  PURCHASE_PAYMENT: 'Money out',
  EXPENSE: 'Expense',
  LOAN: 'Loan received',
  LOAN_PAYMENT: 'Loan repayment',
  TRANSFER: 'Transfer',
  MONEY_OPEN: 'Opening balance',
  VOUCHER: 'Voucher',
  FIXED_ASSET: 'Fixed asset bought',
}

/**
 * Balance of every account as of the start of `asOf` (default: everything), read from the general
 * ledger. Cheques received but not yet cleared are held under "cheques in hand", not in an account.
 */
export async function accountBalances(businessId: string, asOf?: Date): Promise<AccountSummary> {
  const before = asOf ?? FAR_FUTURE
  const [accounts, rows] = await Promise.all([
    prisma.moneyAccount.findMany({ where: { businessId }, orderBy: [{ type: 'asc' }, { createdAt: 'asc' }] }),
    prisma.$queryRaw<{ key: string; sourceType: string; debit: string; credit: string }[]>`
      SELECT a."key", e."sourceType", COALESCE(SUM(l."debit"), 0)::text AS debit, COALESCE(SUM(l."credit"), 0)::text AS credit
      FROM "JournalLine" l
      JOIN "JournalEntry" e ON e."id" = l."entryId"
      JOIN "LedgerAccount" a ON a."id" = l."accountId"
      WHERE e."businessId" = ${businessId} AND e."date" < ${before} AND (a."key" LIKE 'MONEY:%' OR a."key" = ${ACCT.CHEQUES.key})
      GROUP BY a."key", e."sourceType"`,
  ])

  const net = (key: string, pick: (sourceType: string) => boolean, side: 'debit' | 'credit') =>
    rows.filter((r) => r.key === key && pick(r.sourceType)).reduce((t, r) => t.plus(dec(r[side])), new Decimal(0))

  const result: AccountBalance[] = accounts.map((a) => {
    const key = moneyKey(a.id)
    const opening = net(key, (t) => t === 'MONEY_OPEN', 'debit').minus(net(key, (t) => t === 'MONEY_OPEN', 'credit'))
    const transfersIn = net(key, (t) => t === 'TRANSFER', 'debit')
    const transfersOut = net(key, (t) => t === 'TRANSFER', 'credit')
    const other = (t: string) => t !== 'MONEY_OPEN' && t !== 'TRANSFER'
    const received = net(key, other, 'debit')
    const paid = net(key, other, 'credit')
    return {
      id: a.id, name: a.name, type: a.type,
      opening, received, paid, transfersIn, transfersOut,
      balance: opening.plus(received).plus(transfersIn).minus(paid).minus(transfersOut),
    }
  })
  const chequesInHand = rows
    .filter((r) => r.key === ACCT.CHEQUES.key)
    .reduce((t, r) => t.plus(dec(r.debit)).minus(dec(r.credit)), new Decimal(0))
  const total = (t: AccountType) => result.filter((r) => r.type === t).reduce((s, r) => s.plus(r.balance), new Decimal(0))
  return { accounts: result, chequesInHand, cash: total('CASH'), bank: total('BANK') }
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
  const account = await prisma.moneyAccount.findFirst({ where: { id: accountId, businessId } })
  if (!account) return null

  const [openingSummary, lines] = await Promise.all([
    accountBalances(businessId, from),
    prisma.journalLine.findMany({
      where: { account: { businessId, key: moneyKey(accountId) }, entry: { date: { gte: from, lt: to }, sourceType: { not: 'MONEY_OPEN' } } },
      include: { entry: { select: { date: true, narration: true, sourceType: true, createdAt: true } } },
    }),
  ])
  lines.sort((a, b) => a.entry.date.getTime() - b.entry.date.getTime() || a.entry.createdAt.getTime() - b.entry.createdAt.getTime())

  const rows: LedgerRow[] = lines.map((l) => {
    const received = dec(l.debit)
    const t = l.entry.sourceType
    const kind = t === 'TRANSFER' ? (received.isZero() ? 'Transfer out' : 'Transfer in') : (SOURCE_LABEL[t] ?? t)
    return { date: l.entry.date, kind, particulars: l.entry.narration ?? '', received, paid: dec(l.credit) }
  })
  const opening = openingSummary.accounts.find((a) => a.id === accountId)?.balance ?? new Decimal(0)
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
