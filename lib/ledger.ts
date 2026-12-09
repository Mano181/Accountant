import Decimal from 'decimal.js'
import type { LedgerGroup, Prisma } from '@prisma/client'
import { prisma } from './db'
import { STOCK_FAMILIES, FAMILY_REF_TYPES } from './stock-families'

/**
 * Double-entry ledger. Every source document or money movement has at most one JournalEntry,
 * rebuilt from the source (and, for goods, from the stock ledger) whenever it changes:
 *
 *   await postSource(tx, businessId, 'INVOICE', invoice.id)   // after creating or editing
 *   await removeSource(tx, businessId, 'PAYMENT', payment.id) // after deleting
 *
 * Rebuilding rather than patching keeps edits, cancellations and reversals simple: the entry is
 * always exactly what the source says now. `verifyLedger` re-derives every entry in memory and
 * reports anything stored that differs, so a code path that forgets to post is caught.
 */

type Tx = Prisma.TransactionClient
type Client = Tx | typeof prisma

export type SourceType =
  | 'INVOICE'
  | 'PURCHASE'
  | 'CREDIT_NOTE'
  | 'DEBIT_NOTE'
  | 'PAYMENT'
  | 'PURCHASE_PAYMENT'
  | 'EXPENSE'
  | 'TRANSFER'
  | 'LOAN'
  | 'LOAN_PAYMENT'
  | 'MONEY_OPEN'
  | 'PARTY_OPEN'
  | 'STOCK_MOVE'
  | 'VOUCHER'
  | 'FIXED_ASSET'

const dec = (v: { toString(): string } | null | undefined) => new Decimal(v == null ? 0 : v.toString())
const ZERO = new Decimal(0)
const q4 = (d: Decimal) => d.toDecimalPlaces(4, Decimal.ROUND_HALF_UP)
const isRegistered = (gstin: string | null | undefined) => (gstin ?? '').length === 15

/** Expense category that records tax paid to the government; it reduces GST owed, not profit. */
export const GST_PAYMENT_CATEGORY = 'GST payment'
export const isGstPayment = (category: string) => category.toLowerCase() === GST_PAYMENT_CATEGORY.toLowerCase()

/** Opening balances sit at the start of time so they are in every report. */
export const EPOCH = new Date(Date.UTC(1970, 0, 1))

// ─── Accounts ────────────────────────────────────────────────────────────────

interface Acct { key: string; name: string; group: LedgerGroup }

export const ACCT = {
  DEBTORS: { key: 'DEBTORS', name: 'Debtors (customers owe us)', group: 'ASSET' },
  CHEQUES: { key: 'CHEQUES_IN_HAND', name: 'Cheques in hand', group: 'ASSET' },
  STOCK: { key: 'STOCK', name: 'Stock', group: 'ASSET' },
  GST_INPUT: { key: 'GST_INPUT', name: 'GST input credit', group: 'ASSET' },
  UNASSIGNED: { key: 'MONEY_UNASSIGNED', name: 'Money not assigned to an account', group: 'ASSET' },
  FIXED_ASSETS: { key: 'FIXED_ASSETS', name: 'Fixed assets (at cost)', group: 'ASSET' },
  ACCUM_DEP: { key: 'ACCUM_DEP', name: 'Accumulated depreciation', group: 'ASSET' },
  CHEQUES_ISSUED: { key: 'CHEQUES_ISSUED', name: 'Cheques issued, not yet cleared', group: 'LIABILITY' },
  DRAWINGS: { key: 'DRAWINGS', name: 'Owner drawings', group: 'EQUITY' },
  DISCOUNT_RECEIVED: { key: 'DISCOUNT_RECEIVED', name: 'Discount received from suppliers', group: 'INCOME' },
  BAD_DEBTS: { key: 'BAD_DEBTS', name: 'Bad debts written off', group: 'EXPENSE' },
  DEPRECIATION: { key: 'DEPRECIATION', name: 'Depreciation', group: 'EXPENSE' },
  CREDITORS: { key: 'CREDITORS', name: 'Creditors (we owe suppliers)', group: 'LIABILITY' },
  GST_OUTPUT: { key: 'GST_OUTPUT', name: 'GST payable', group: 'LIABILITY' },
  LOANS: { key: 'LOANS', name: 'Loans', group: 'LIABILITY' },
  CAPITAL: { key: 'CAPITAL', name: 'Capital', group: 'EQUITY' },
  SALES: { key: 'SALES', name: 'Sales', group: 'INCOME' },
  SALES_RETURNS: { key: 'SALES_RETURNS', name: 'Sales returns', group: 'INCOME' },
  COGS: { key: 'COGS', name: 'Cost of goods sold', group: 'EXPENSE' },
  PURCHASE_EXPENSE: { key: 'PURCHASE_EXPENSE', name: 'Purchases not held as stock', group: 'EXPENSE' },
  STOCK_CORRECTION: { key: 'STOCK_CORRECTION', name: 'Stock gains and losses', group: 'EXPENSE' },
  ROUND_OFF: { key: 'ROUND_OFF', name: 'Round off', group: 'EXPENSE' },
  LOAN_INTEREST: { key: 'LOAN_INTEREST', name: 'Loan interest', group: 'EXPENSE' },
  INELIGIBLE_GST: { key: 'INELIGIBLE_GST', name: 'GST that cannot be claimed', group: 'EXPENSE' },
} as const satisfies Record<string, Acct>

export const moneyKey = (accountId: string) => `MONEY:${accountId}`
export const expenseKey = (category: string) => `EXP:${category}`
export const incomeKey = (category: string) => `INC:${category}`

/**
 * Accounts a journal voucher may not touch, because each is kept in step with records of its own:
 * stock with the stock ledger, cheques with the cheque registers, GST with the documents it is filed
 * from, dues with invoices, bills and payments, and loans with the loan records. Everything else is open.
 */
export const JOURNAL_BLOCKED: string[] = [
  ACCT.STOCK.key, ACCT.CHEQUES.key, ACCT.CHEQUES_ISSUED.key, ACCT.GST_INPUT.key, ACCT.GST_OUTPUT.key,
  ACCT.UNASSIGNED.key, ACCT.COGS.key, ACCT.STOCK_CORRECTION.key,
  ACCT.DEBTORS.key, ACCT.CREDITORS.key, ACCT.LOANS.key,
]

/** The account behind a ledger key (system, money, expense category or income category), or null if it is not one. */
export async function describeAccount(c: Client, businessId: string, key: string): Promise<Acct | null> {
  const system = Object.values(ACCT).find((a) => a.key === key)
  if (system) return system
  if (key.startsWith('MONEY:')) {
    const a = await moneyAcct(c, businessId, key.slice('MONEY:'.length))
    return a.key === key ? a : null
  }
  if (key.startsWith('EXP:') && key.length > 4) return { key, name: key.slice(4), group: 'EXPENSE' }
  if (key.startsWith('INC:') && key.length > 4) return { key, name: key.slice(4), group: 'INCOME' }
  return null
}

// ─── Entry building ──────────────────────────────────────────────────────────

interface LineSpec extends Acct {
  partyId?: string | null
  debit: Decimal
  credit: Decimal
}
export interface BuiltEntry {
  date: Date
  narration: string
  lines: LineSpec[]
}

/** A line on its normal side; a negative amount lands on the other side. */
const dr = (a: Acct, amount: Decimal, partyId?: string | null): LineSpec =>
  amount.isNegative()
    ? { ...a, partyId, debit: ZERO, credit: amount.negated() }
    : { ...a, partyId, debit: amount, credit: ZERO }
const cr = (a: Acct, amount: Decimal, partyId?: string | null): LineSpec =>
  amount.isNegative()
    ? { ...a, partyId, debit: amount.negated(), credit: ZERO }
    : { ...a, partyId, debit: ZERO, credit: amount }

async function moneyAcct(c: Client, businessId: string, accountId: string | null | undefined): Promise<Acct> {
  if (accountId) {
    const a = await c.moneyAccount.findFirst({ where: { id: accountId, businessId }, select: { name: true } })
    if (a) return { key: moneyKey(accountId), name: a.name, group: 'ASSET' }
  }
  return ACCT.UNASSIGNED
}

/** Net rupee value of a document's stock movements (live rows and their reversals). */
async function stockValue(c: Client, businessId: string, refId: string, refTypes: readonly string[]): Promise<Decimal> {
  const r = await c.stockLedger.aggregate({
    where: { businessId, refId, refType: { in: [...refTypes] } },
    _sum: { valueDelta: true },
  })
  return dec(r._sum.valueDelta)
}

/** Goods leaving (value < 0) cost money; goods coming back (value > 0) reduce it. */
const costOfSales = (value: Decimal): LineSpec[] => [dr(ACCT.COGS, value.negated()), dr(ACCT.STOCK, value)]

const taxOf = (d: { cgstAmt: unknown; sgstAmt: unknown; igstAmt: unknown }) =>
  dec(d.cgstAmt as never).plus(dec(d.sgstAmt as never)).plus(dec(d.igstAmt as never))

type Builder = (c: Client, businessId: string, id: string) => Promise<BuiltEntry | null>

const buildInvoice: Builder = async (c, businessId, id) => {
  const inv = await c.invoice.findFirst({ where: { id, businessId } })
  if (!inv) return null
  const lines: LineSpec[] = []
  if (inv.status !== 'CANCELLED') {
    const sub = dec(inv.subTotal), tax = taxOf(inv), total = dec(inv.total)
    lines.push(
      dr(ACCT.DEBTORS, total, inv.partyId),
      cr(ACCT.SALES, sub),
      cr(ACCT.GST_OUTPUT, tax),
      cr(ACCT.ROUND_OFF, total.minus(sub).minus(tax)),
    )
  }
  lines.push(...costOfSales(await stockValue(c, businessId, id, STOCK_FAMILIES.invoice)))
  return { date: inv.date, narration: `Invoice ${inv.number}`, lines }
}

const buildCreditNote: Builder = async (c, businessId, id) => {
  const note = await c.creditNote.findFirst({ where: { id, businessId } })
  if (!note) return null
  const sub = dec(note.subTotal), tax = taxOf(note), total = dec(note.total)
  return {
    date: note.date,
    narration: `Credit note ${note.number}`,
    lines: [
      dr(ACCT.SALES_RETURNS, sub),
      dr(ACCT.GST_OUTPUT, tax),
      dr(ACCT.ROUND_OFF, total.minus(sub).minus(tax)),
      cr(ACCT.DEBTORS, total, note.partyId),
      ...costOfSales(await stockValue(c, businessId, id, STOCK_FAMILIES.creditNote)),
    ],
  }
}

const buildPurchase: Builder = async (c, businessId, id) => {
  const p = await c.purchase.findFirst({ where: { id, businessId }, include: { party: { select: { gstin: true } } } })
  if (!p) return null
  const value = await stockValue(c, businessId, id, STOCK_FAMILIES.purchase)
  const lines: LineSpec[] = [dr(ACCT.STOCK, value)]
  let sub = ZERO
  if (p.status !== 'CANCELLED') {
    sub = dec(p.subTotal)
    const tax = taxOf(p), total = dec(p.total)
    const claimable = p.reverseCharge || isRegistered(p.party.gstin)
    lines.push(
      dr(claimable ? ACCT.GST_INPUT : ACCT.INELIGIBLE_GST, tax),
      dr(ACCT.ROUND_OFF, total.minus(sub).minus(tax)),
      cr(ACCT.CREDITORS, total, p.partyId),
    )
  }
  // Whatever of the taxable value was not stock (free-text lines) is a cost of the period
  lines.push(dr(ACCT.PURCHASE_EXPENSE, sub.minus(value)))
  return { date: p.date, narration: `Purchase ${p.billNo}`, lines }
}

const buildDebitNote: Builder = async (c, businessId, id) => {
  const note = await c.debitNote.findFirst({ where: { id, businessId }, include: { party: { select: { gstin: true } } } })
  if (!note) return null
  const value = await stockValue(c, businessId, id, STOCK_FAMILIES.debitNote)
  const sub = dec(note.subTotal), tax = taxOf(note), total = dec(note.total)
  const claimable = isRegistered(note.party.gstin)
  return {
    date: note.date,
    narration: `Debit note ${note.number}`,
    lines: [
      dr(ACCT.CREDITORS, total, note.partyId),
      dr(ACCT.STOCK, value), // goods sent back: negative value, so a credit
      cr(claimable ? ACCT.GST_INPUT : ACCT.INELIGIBLE_GST, tax),
      cr(ACCT.ROUND_OFF, total.minus(sub).minus(tax)),
      // Taxable value that was not stock
      cr(ACCT.PURCHASE_EXPENSE, sub.plus(value)),
    ],
  }
}

/** A customer payment is in the account unless it is a cheque that has not cleared. */
const buildPayment: Builder = async (c, businessId, id) => {
  const p = await c.payment.findFirst({ where: { id, businessId } })
  if (!p) return null
  const amount = dec(p.amount)
  // A written-off bad debt settles invoices but no money moved: it is a cost
  if (p.writeOff) {
    return { date: p.date, narration: 'Bad debt written off', lines: [dr(ACCT.BAD_DEBTS, amount), cr(ACCT.DEBTORS, amount, p.partyId)] }
  }
  const inAccount = p.mode !== 'CHEQUE' || p.chequeStatus === 'CLEARED'
  const where = inAccount ? await moneyAcct(c, businessId, p.accountId) : ACCT.CHEQUES
  return {
    date: p.date,
    narration: `Payment received${p.reference ? ` (${p.reference})` : ''}`,
    lines: [dr(where, amount), cr(ACCT.DEBTORS, amount, p.partyId)],
  }
}

const buildPurchasePayment: Builder = async (c, businessId, id) => {
  const p = await c.purchasePayment.findFirst({ where: { id, businessId } })
  if (!p) return null
  const amount = dec(p.amount), discount = dec(p.discount)
  // Until the supplier's cheque clears the money is still in the bank, but the bill is settled
  const paidFrom = p.chequeStatus === 'ISSUED' ? ACCT.CHEQUES_ISSUED : await moneyAcct(c, businessId, p.accountId)
  return {
    date: p.date,
    narration: `Payment to supplier${p.reference ? ` (${p.reference})` : ''}`,
    lines: [dr(ACCT.CREDITORS, amount.plus(discount), p.partyId), cr(paidFrom, amount), cr(ACCT.DISCOUNT_RECEIVED, discount)],
  }
}

const buildExpense: Builder = async (c, businessId, id) => {
  const e = await c.expense.findFirst({ where: { id, businessId } })
  if (!e) return null
  const amount = dec(e.amount)
  const paidFrom = cr(await moneyAcct(c, businessId, e.accountId), amount)
  if (isGstPayment(e.category)) {
    return { date: e.date, narration: 'GST paid to the government', lines: [dr(ACCT.GST_OUTPUT, amount), paidFrom] }
  }
  const gst = dec(e.gstAmt)
  return {
    date: e.date,
    narration: `Expense: ${e.category}`,
    lines: [dr({ key: expenseKey(e.category), name: e.category, group: 'EXPENSE' }, amount.minus(gst)), dr(ACCT.GST_INPUT, gst), paidFrom],
  }
}

const buildTransfer: Builder = async (c, businessId, id) => {
  const t = await c.accountTransfer.findFirst({ where: { id, businessId } })
  if (!t) return null
  const amount = dec(t.amount)
  return {
    date: t.date,
    narration: 'Transfer between accounts',
    lines: [dr(await moneyAcct(c, businessId, t.toAccountId), amount), cr(await moneyAcct(c, businessId, t.fromAccountId), amount)],
  }
}

const buildLoan: Builder = async (c, businessId, id) => {
  const l = await c.loan.findFirst({ where: { id, businessId } })
  if (!l) return null
  const amount = dec(l.principalAmt)
  return {
    date: l.disbursalDate,
    narration: `Loan ${l.number} from ${l.lenderName}`,
    lines: [dr(await moneyAcct(c, businessId, l.accountId), amount), cr(ACCT.LOANS, amount)],
  }
}

/** Interest is a cost; every other loan payment reduces what is owed. */
const buildLoanPayment: Builder = async (c, businessId, id) => {
  const p = await c.loanPayment.findFirst({ where: { id, loan: { businessId } }, include: { loan: { select: { number: true } } } })
  if (!p) return null
  const amount = dec(p.amount)
  return {
    date: p.date,
    narration: `Loan ${p.loan.number}: ${p.type.toLowerCase()}`,
    lines: [dr(p.type === 'INTEREST' ? ACCT.LOAN_INTEREST : ACCT.LOANS, amount), cr(await moneyAcct(c, businessId, p.accountId), amount)],
  }
}

const buildMoneyOpening: Builder = async (c, businessId, id) => {
  const a = await c.moneyAccount.findFirst({ where: { id, businessId } })
  if (!a || dec(a.openingBalance).isZero()) return null
  return {
    date: EPOCH,
    narration: `Opening balance: ${a.name}`,
    lines: [dr(await moneyAcct(c, businessId, a.id), dec(a.openingBalance)), cr(ACCT.CAPITAL, dec(a.openingBalance))],
  }
}

/** What a customer owed, or a supplier was owed, when the books began. */
const buildPartyOpening: Builder = async (c, businessId, id) => {
  const p = await c.party.findFirst({ where: { id, businessId } })
  if (!p || dec(p.openingBalance).isZero()) return null
  const amount = dec(p.openingBalance)
  return {
    date: EPOCH,
    narration: `Opening balance: ${p.name}`,
    lines: p.type === 'SUPPLIER'
      ? [dr(ACCT.CAPITAL, amount), cr(ACCT.CREDITORS, amount, p.id)]
      : [dr(ACCT.DEBTORS, amount, p.id), cr(ACCT.CAPITAL, amount)],
  }
}

/** Opening stock and stock corrections (movements that belong to no sale, purchase or return). */
const buildStockMove: Builder = async (c, businessId, id) => {
  const row = await c.stockLedger.findFirst({ where: { id, businessId }, include: { item: { select: { name: true } } } })
  if (!row || FAMILY_REF_TYPES.includes(row.refType ?? '')) return null
  const value = dec(row.valueDelta)
  const opening = row.reason === 'OPENING'
  // FIFO: a purchase that fills earlier negative stock settles the real cost of those sales
  const fill = row.refType === 'FIFO_DEFICIT_FILL'
  return {
    date: row.date,
    narration: `${opening ? 'Opening stock' : fill ? 'Cost of goods corrected (FIFO)' : 'Stock correction'}: ${row.item.name}`,
    lines: [dr(ACCT.STOCK, value), cr(opening ? ACCT.CAPITAL : fill ? ACCT.COGS : ACCT.STOCK_CORRECTION, value)],
  }
}

const buildFixedAsset: Builder = async (c, businessId, id) => {
  const a = await c.fixedAsset.findFirst({ where: { id, businessId } })
  if (!a) return null
  const cost = dec(a.cost)
  return {
    date: a.date,
    narration: `Fixed asset: ${a.name}`,
    lines: [dr(ACCT.FIXED_ASSETS, cost), cr(await moneyAcct(c, businessId, a.accountId), cost)],
  }
}

/** Entries with no sale, purchase or payment behind them: capital, drawings, other income, depreciation, journals. */
const buildVoucher: Builder = async (c, businessId, id) => {
  const v = await c.voucher.findFirst({ where: { id, businessId }, include: { lines: true } })
  if (!v) return null
  const amount = dec(v.amount)
  const money = () => moneyAcct(c, businessId, v.accountId)
  const narration = (fallback: string) => v.narration?.trim() || fallback
  switch (v.kind) {
    case 'CAPITAL_IN':
      return { date: v.date, narration: narration('Capital introduced'), lines: [dr(await money(), amount), cr(ACCT.CAPITAL, amount)] }
    case 'DRAWINGS':
      return { date: v.date, narration: narration('Owner drawings'), lines: [dr(ACCT.DRAWINGS, amount), cr(await money(), amount)] }
    case 'OTHER_INCOME': {
      const category = v.category?.trim() || 'Other income'
      const income: Acct = { key: incomeKey(category), name: category, group: 'INCOME' }
      return { date: v.date, narration: narration(`Income: ${category}`), lines: [dr(await money(), amount), cr(income, amount)] }
    }
    case 'DEPRECIATION':
      return { date: v.date, narration: narration(`Depreciation ${v.period ?? ''}`.trim()), lines: [dr(ACCT.DEPRECIATION, amount), cr(ACCT.ACCUM_DEP, amount)] }
    case 'JOURNAL': {
      const lines: LineSpec[] = []
      for (const l of v.lines) {
        const acct = await describeAccount(c, businessId, l.ledgerKey)
        if (!acct) throw new Error(`Journal voucher ${v.id} uses an unknown account ${l.ledgerKey}`)
        lines.push(dr(acct, dec(l.debit), l.partyId), cr(acct, dec(l.credit), l.partyId))
      }
      return { date: v.date, narration: narration('Journal voucher'), lines }
    }
  }
}

const BUILDERS: Record<SourceType, Builder> = {
  VOUCHER: buildVoucher,
  FIXED_ASSET: buildFixedAsset,
  INVOICE: buildInvoice,
  PURCHASE: buildPurchase,
  CREDIT_NOTE: buildCreditNote,
  DEBIT_NOTE: buildDebitNote,
  PAYMENT: buildPayment,
  PURCHASE_PAYMENT: buildPurchasePayment,
  EXPENSE: buildExpense,
  TRANSFER: buildTransfer,
  LOAN: buildLoan,
  LOAN_PAYMENT: buildLoanPayment,
  MONEY_OPEN: buildMoneyOpening,
  PARTY_OPEN: buildPartyOpening,
  STOCK_MOVE: buildStockMove,
}


/** The entry a source should have right now, with empty lines dropped; null if it should have none. */
export async function buildEntry(c: Client, businessId: string, type: SourceType, id: string): Promise<BuiltEntry | null> {
  const built = await BUILDERS[type](c, businessId, id)
  if (!built) return null
  const lines = built.lines
    .map((l) => ({ ...l, debit: q4(l.debit), credit: q4(l.credit) }))
    .filter((l) => !l.debit.isZero() || !l.credit.isZero())
  if (lines.length === 0) return null
  const debit = lines.reduce((s, l) => s.plus(l.debit), ZERO)
  const credit = lines.reduce((s, l) => s.plus(l.credit), ZERO)
  if (!debit.equals(credit)) {
    throw new LedgerImbalanceError(`${type} ${id}: debits ${debit} do not equal credits ${credit}`)
  }
  return { ...built, lines }
}

export class LedgerImbalanceError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LedgerImbalanceError'
  }
}

// ─── Posting ─────────────────────────────────────────────────────────────────

async function accountId(tx: Tx, businessId: string, a: Acct, cache: Map<string, string>): Promise<string> {
  const hit = cache.get(a.key)
  if (hit) return hit
  const where = { businessId_key: { businessId, key: a.key } }
  let row: { id: string }
  try {
    row = await tx.ledgerAccount.upsert({ where, update: { name: a.name }, create: { businessId, key: a.key, name: a.name, group: a.group }, select: { id: true } })
  } catch (e) {
    // Two requests creating the same account at once: the other one won, so read it
    if ((e as { code?: string }).code !== 'P2002') throw e
    row = await tx.ledgerAccount.findUniqueOrThrow({ where, select: { id: true } })
  }
  cache.set(a.key, row.id)
  return row.id
}

/** Rebuild the entry for one source inside the caller's transaction (replacing any earlier one). */
export async function postSource(tx: Tx, businessId: string, type: SourceType, id: string): Promise<void> {
  const built = await buildEntry(tx, businessId, type, id)
  await tx.journalEntry.deleteMany({ where: { businessId, sourceType: type, sourceId: id } })
  if (!built) return
  const cache = new Map<string, string>()
  const lines = []
  for (const l of built.lines) {
    lines.push({
      accountId: await accountId(tx, businessId, l, cache),
      partyId: l.partyId ?? null,
      debit: l.debit.toString(),
      credit: l.credit.toString(),
    })
  }
  await tx.journalEntry.create({
    data: { businessId, date: built.date, sourceType: type, sourceId: id, narration: built.narration, lines: { create: lines } },
  })
}

/** Post several sources of the same kind. */
export async function postSources(tx: Tx, businessId: string, type: SourceType, ids: string[]): Promise<void> {
  for (const id of new Set(ids)) await postSource(tx, businessId, type, id)
}

/** Drop the entry of a source that no longer exists. */
export async function removeSource(tx: Tx, businessId: string, type: SourceType, id: string): Promise<void> {
  await tx.journalEntry.deleteMany({ where: { businessId, sourceType: type, sourceId: id } })
}

/**
 * Post the stock-only part of whatever just moved stock. Documents carry their goods in their own
 * entry; openings and corrections have no document, so each ledger row is its own source.
 */
export async function postStockMoves(tx: Tx, businessId: string, ledgerIds: string[]): Promise<void> {
  for (const id of ledgerIds) await postSource(tx, businessId, 'STOCK_MOVE', id)
}

// ─── Whole-business operations ───────────────────────────────────────────────

/** Every source that could have an entry, so a full rebuild or check reaches all of them. */
export async function listSources(c: Client, businessId: string): Promise<{ type: SourceType; id: string }[]> {
  const ids = async (rows: Promise<{ id: string }[]>, type: SourceType) => (await rows).map((r) => ({ type, id: r.id }))
  const sel = { select: { id: true } }
  const parts = await Promise.all([
    ids(c.invoice.findMany({ where: { businessId }, ...sel }), 'INVOICE'),
    ids(c.purchase.findMany({ where: { businessId }, ...sel }), 'PURCHASE'),
    ids(c.creditNote.findMany({ where: { businessId }, ...sel }), 'CREDIT_NOTE'),
    ids(c.debitNote.findMany({ where: { businessId }, ...sel }), 'DEBIT_NOTE'),
    ids(c.payment.findMany({ where: { businessId }, ...sel }), 'PAYMENT'),
    ids(c.purchasePayment.findMany({ where: { businessId }, ...sel }), 'PURCHASE_PAYMENT'),
    ids(c.expense.findMany({ where: { businessId }, ...sel }), 'EXPENSE'),
    ids(c.accountTransfer.findMany({ where: { businessId }, ...sel }), 'TRANSFER'),
    ids(c.loan.findMany({ where: { businessId }, ...sel }), 'LOAN'),
    ids(c.loanPayment.findMany({ where: { loan: { businessId } }, ...sel }), 'LOAN_PAYMENT'),
    ids(c.voucher.findMany({ where: { businessId }, ...sel }), 'VOUCHER'),
    ids(c.fixedAsset.findMany({ where: { businessId }, ...sel }), 'FIXED_ASSET'),
    ids(c.moneyAccount.findMany({ where: { businessId }, ...sel }), 'MONEY_OPEN'),
    ids(c.party.findMany({ where: { businessId }, ...sel }), 'PARTY_OPEN'),
    ids(
      c.stockLedger.findMany({ where: { businessId, OR: [{ refType: null }, { refType: { notIn: FAMILY_REF_TYPES } }] }, ...sel }),
      'STOCK_MOVE',
    ),
  ])
  return parts.flat()
}

/** Throw away the business's ledger and rebuild it from the source records. Idempotent. */
export async function rebuildLedger(businessId: string): Promise<{ entries: number }> {
  return prisma.$transaction(
    async (tx) => {
      await tx.journalEntry.deleteMany({ where: { businessId } })
      for (const s of await listSources(tx, businessId)) await postSource(tx, businessId, s.type, s.id)
      return { entries: await tx.journalEntry.count({ where: { businessId } }) }
    },
    { timeout: 300_000, maxWait: 30_000 },
  )
}

export interface LedgerProblem {
  kind: 'missing' | 'mismatch' | 'orphan'
  sourceType: string
  sourceId: string
  detail: string
}

const signature = (lines: { key: string; partyId: string | null; debit: Decimal; credit: Decimal }[]) => {
  const m = new Map<string, { debit: Decimal; credit: Decimal }>()
  for (const l of lines) {
    const k = `${l.key}|${l.partyId ?? ''}`
    const cur = m.get(k) ?? { debit: ZERO, credit: ZERO }
    m.set(k, { debit: cur.debit.plus(l.debit), credit: cur.credit.plus(l.credit) })
  }
  return [...m.entries()]
    .map(([k, v]) => `${k}|${q4(v.debit)}|${q4(v.credit)}`)
    .filter((s) => !/\|0\|0$/.test(s))
    .sort()
    .join('\n')
}

/**
 * Re-derive every entry from the source records and compare it with what is stored. Returns the
 * differences: a source whose entry is missing, stale, or kept after its source was deleted.
 * An empty list means the ledger is exactly what the documents say.
 */
export async function verifyLedger(businessId: string, client: Client = prisma): Promise<LedgerProblem[]> {
  const [stored, sources] = await Promise.all([
    client.journalEntry.findMany({ where: { businessId }, include: { lines: { include: { account: { select: { key: true } } } } } }),
    listSources(client, businessId),
  ])
  const byKey = new Map(stored.map((e) => [`${e.sourceType}:${e.sourceId}`, e]))
  const problems: LedgerProblem[] = []
  const seen = new Set<string>()

  for (const s of sources) {
    const k = `${s.type}:${s.id}`
    seen.add(k)
    const want = await buildEntry(client, businessId, s.type, s.id)
    const have = byKey.get(k)
    if (!want && !have) continue
    if (want && !have) {
      problems.push({ kind: 'missing', sourceType: s.type, sourceId: s.id, detail: 'no entry posted' })
      continue
    }
    if (!want && have) {
      problems.push({ kind: 'orphan', sourceType: s.type, sourceId: s.id, detail: 'entry exists but the source has none' })
      continue
    }
    const wantSig = signature(want!.lines.map((l) => ({ key: l.key, partyId: l.partyId ?? null, debit: l.debit, credit: l.credit })))
    const haveSig = signature(have!.lines.map((l) => ({ key: l.account.key, partyId: l.partyId, debit: dec(l.debit), credit: dec(l.credit) })))
    if (wantSig !== haveSig || want!.date.getTime() !== have!.date.getTime()) {
      problems.push({ kind: 'mismatch', sourceType: s.type, sourceId: s.id, detail: `expected\n${wantSig}\nstored\n${haveSig}` })
    }
  }
  for (const e of stored) {
    if (!seen.has(`${e.sourceType}:${e.sourceId}`)) {
      problems.push({ kind: 'orphan', sourceType: e.sourceType, sourceId: e.sourceId, detail: 'the source no longer exists' })
    }
  }
  return problems
}

/** Accounts a journal voucher can use, grouped for a picker: the books' own accounts, money accounts, and expense and income heads. */
export async function journalAccountOptions(c: Client, businessId: string, expenseCategories: readonly string[]): Promise<{ key: string; name: string; group: LedgerGroup }[]> {
  const [money, used] = await Promise.all([
    c.moneyAccount.findMany({ where: { businessId }, orderBy: [{ type: 'asc' }, { createdAt: 'asc' }], select: { id: true, name: true } }),
    c.ledgerAccount.findMany({ where: { businessId, OR: [{ key: { startsWith: 'EXP:' } }, { key: { startsWith: 'INC:' } }] }, select: { key: true, name: true, group: true } }),
  ])
  const options = new Map<string, { key: string; name: string; group: LedgerGroup }>()
  for (const a of Object.values(ACCT)) if (!JOURNAL_BLOCKED.includes(a.key)) options.set(a.key, { ...a })
  for (const m of money) options.set(moneyKey(m.id), { key: moneyKey(m.id), name: m.name, group: 'ASSET' })
  for (const cat of expenseCategories) if (!isGstPayment(cat)) options.set(expenseKey(cat), { key: expenseKey(cat), name: cat, group: 'EXPENSE' })
  for (const u of used) if (!isGstPayment(u.name)) options.set(u.key, u)
  return [...options.values()]
}
