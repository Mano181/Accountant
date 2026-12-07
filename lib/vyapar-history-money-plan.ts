import Decimal from 'decimal.js'
import { allocateInOrder } from './allocation'
import { invoiceStatus } from './gst'
import { TXN, type HistoryDoc, type HistoryPayment, type VyaparHistory } from './vyapar-history-read'

/**
 * How a Vyapar backup's payments settle its documents. Pure: no database, nothing logged.
 *
 * Vyapar settles a document with the cash typed on it plus the rows in `kb_txn_links` (a payment, or a credit or debit
 * note, linked to a bill for an amount). Payments linked to nothing sit as "unused" advances. The app keeps the same
 * links as allocation rows (`planLinks`), then (owner decision 1) spreads what is left of each party's payments
 * oldest-first over that party's open documents (`spreadAdvances`). `simulateMoney` runs both over the parsed model
 * so the importer's database result can be compared with an independent expectation.
 */

const D0 = new Decimal(0)
const D = (v: Decimal.Value) => new Decimal(v)
const money = (v: Decimal.Value) => D(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)

export interface LinkAlloc { sourceTxn: number; docTxn: number; amount: Decimal }

export interface LinkPlan {
  /** Customer and supplier payments to the sales and purchases their links name. */
  paymentAllocs: LinkAlloc[]
  /** Credit notes to sales, debit notes to purchases. */
  noteAllocs: LinkAlloc[]
  /** Part of a payment linked to a party's opening balance: the app has no document for it, so it stays an advance and is not spread. */
  reservedPayment: Map<number, Decimal>
  /** The same for credit notes (they stay unapplied). */
  reservedNote: Map<number, Decimal>
  /** Sale-to-purchase netting links: not representable, left open. */
  netting: { count: number; amount: Decimal }
  /** Counts by code of links that could not be written as they stand. */
  issues: Record<string, number>
}

/** What a document still owes after the cash typed on it. */
export const dueAfterCash = (d: Pick<HistoryDoc, 'total' | 'cash'>) => Decimal.max(D0, money(d.total).minus(money(d.cash)))

export function planLinks(model: VyaparHistory): LinkPlan {
  const plan: LinkPlan = { paymentAllocs: [], noteAllocs: [], reservedPayment: new Map(), reservedNote: new Map(), netting: { count: 0, amount: D0 }, issues: {} }
  const note = (c: string) => { plan.issues[c] = (plan.issues[c] ?? 0) + 1 }

  const sales = new Map(model.sales.map((d) => [d.txnId, d]))
  const purchases = new Map(model.purchases.map((d) => [d.txnId, d]))
  const payIn = new Map(model.paymentsIn.map((p) => [p.txnId, p]))
  const payOut = new Map(model.paymentsOut.map((p) => [p.txnId, p]))
  const credit = new Map(model.creditNotes.map((d) => [d.txnId, d]))
  const debit = new Map(model.debitNotes.map((d) => [d.txnId, d]))
  const cancelled = new Set(model.cancelledSales.map((d) => d.txnId))

  // What is left of each source and each document as links are applied (a link never takes more than either has)
  const sourceLeft = new Map<number, Decimal>()
  for (const p of [...model.paymentsIn, ...model.paymentsOut]) sourceLeft.set(p.txnId, money(p.amount))
  for (const d of [...model.creditNotes, ...model.debitNotes]) sourceLeft.set(d.txnId, money(d.total))
  const docLeft = new Map<number, Decimal>()
  for (const d of [...model.sales, ...model.purchases]) docLeft.set(d.txnId, dueAfterCash(d))

  const take = (source: number, doc: number | null, want: Decimal) => {
    let amt = Decimal.min(want, sourceLeft.get(source) ?? D0)
    if (doc !== null) amt = Decimal.min(amt, docLeft.get(doc) ?? D0)
    if (amt.lessThan(want)) note('linkClipped')
    amt = Decimal.max(amt, D0)
    sourceLeft.set(source, (sourceLeft.get(source) ?? D0).minus(amt))
    if (doc !== null) docLeft.set(doc, (docLeft.get(doc) ?? D0).minus(amt))
    return amt
  }

  for (const l of [...model.txnLinks].sort((a, b) => a.id - b.id)) {
    const want = money(l.amount)
    if (want.lessThanOrEqualTo(0)) continue
    // Either end can be the first one: pick by type
    const ends = [{ id: l.txn1, type: l.type1 }, { id: l.txn2, type: l.type2 }]
    const find = (type: number) => ends.find((e) => e.type === type)
    const pair = (a: number, b: number) => { const x = find(a), y = find(b); return x && y && x !== y ? [x, y] as const : null }

    let p
    if ((p = pair(TXN.PAYMENT_IN, TXN.SALE))) {
      const pay = payIn.get(p[0].id), doc = sales.get(p[1].id)
      if (!pay || !doc) { note('linkTargetMissing'); continue }
      if (pay.partyId !== doc.partyId) { note('linkOtherParty'); continue }
      const amt = take(pay.txnId, doc.txnId, want)
      if (amt.greaterThan(0)) plan.paymentAllocs.push({ sourceTxn: pay.txnId, docTxn: doc.txnId, amount: amt })
    } else if ((p = pair(TXN.PAYMENT_OUT, TXN.PURCHASE))) {
      const pay = payOut.get(p[0].id), doc = purchases.get(p[1].id)
      if (!pay || !doc) { note('linkTargetMissing'); continue }
      if (pay.partyId !== doc.partyId) { note('linkOtherParty'); continue }
      const amt = take(pay.txnId, doc.txnId, want)
      if (amt.greaterThan(0)) plan.paymentAllocs.push({ sourceTxn: pay.txnId, docTxn: doc.txnId, amount: amt })
    } else if ((p = pair(TXN.CREDIT_NOTE, TXN.SALE))) {
      const cn = credit.get(p[0].id), doc = sales.get(p[1].id)
      if (!cn || !doc) { note('linkTargetMissing'); continue }
      if (cn.partyId !== doc.partyId) { note('linkOtherParty'); continue }
      const amt = take(cn.txnId, doc.txnId, want)
      if (amt.greaterThan(0)) plan.noteAllocs.push({ sourceTxn: cn.txnId, docTxn: doc.txnId, amount: amt })
    } else if ((p = pair(TXN.DEBIT_NOTE, TXN.PURCHASE))) {
      const dn = debit.get(p[0].id), doc = purchases.get(p[1].id)
      if (!dn || !doc) { note('linkTargetMissing'); continue }
      if (dn.partyId !== doc.partyId) { note('linkOtherParty'); continue }
      const amt = take(dn.txnId, doc.txnId, want)
      if (amt.greaterThan(0)) plan.noteAllocs.push({ sourceTxn: dn.txnId, docTxn: doc.txnId, amount: amt })
    } else if ((p = pair(TXN.PAYMENT_IN, TXN.OPENING_RECEIVABLE)) || (p = pair(TXN.PAYMENT_OUT, TXN.OPENING_PAYABLE))) {
      const amt = take(p[0].id, null, want)
      plan.reservedPayment.set(p[0].id, (plan.reservedPayment.get(p[0].id) ?? D0).plus(amt))
    } else if ((p = pair(TXN.CREDIT_NOTE, TXN.OPENING_RECEIVABLE)) || (p = pair(TXN.DEBIT_NOTE, TXN.OPENING_PAYABLE))) {
      const amt = take(p[0].id, null, want)
      plan.reservedNote.set(p[0].id, (plan.reservedNote.get(p[0].id) ?? D0).plus(amt))
    } else if (pair(TXN.PURCHASE, TXN.SALE)) {
      plan.netting.count++
      plan.netting.amount = plan.netting.amount.plus(want)
    } else if (ends.some((e) => cancelled.has(e.id))) {
      note('linkToCancelled')
    } else {
      note('linkUnknown')
    }
  }
  return plan
}

export interface SpreadPayment { id: string; free: Decimal }
export interface SpreadDoc { id: string; due: Decimal }
export interface SpreadAlloc { paymentId: string; docId: string; amount: Decimal }

/**
 * Settle open documents (oldest first, as given) with each payment's unallocated money (oldest payment first, as given),
 * never more than a payment has free or a document owes. A payment bigger than all dues keeps the rest.
 */
export function spreadAdvances(payments: SpreadPayment[], docs: SpreadDoc[]): { allocations: SpreadAlloc[]; remaining: Map<string, Decimal> } {
  const left = docs.map((d) => ({ id: d.id, due: money(d.due) }))
  const allocations: SpreadAlloc[] = []
  const remaining = new Map<string, Decimal>()
  for (const p of payments) {
    const r = allocateInOrder(left, p.free)
    for (const a of r.allocations) {
      allocations.push({ paymentId: p.id, docId: a.id, amount: a.amount })
      const doc = left.find((d) => d.id === a.id)!
      doc.due = money(doc.due.minus(a.amount))
    }
    remaining.set(p.id, r.unallocated)
  }
  return { allocations, remaining }
}

export interface MoneySim {
  plan: LinkPlan
  /** Paid amount per live sale and per purchase (cash at the time, links and notes, then the spread). */
  salePaid: Map<number, Decimal>
  purchasePaid: Map<number, Decimal>
  /** Money left unallocated per payment (reserved opening links included). */
  unallocated: Map<number, Decimal>
  /** Total of each payment side spread over documents by the advances step. */
  spreadIn: Decimal
  spreadOut: Decimal
}

const byDate = <T extends { date: string; txnId: number }>(a: T, b: T) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.txnId - b.txnId)

/** The documents' paid amounts and the payments' leftovers that the importer should end with. */
export function simulateMoney(model: VyaparHistory, spread = true): MoneySim {
  const plan = planLinks(model)
  const salePaid = new Map<number, Decimal>()
  const purchasePaid = new Map<number, Decimal>()
  for (const d of model.sales) salePaid.set(d.txnId, Decimal.min(money(d.cash), money(d.total)))
  for (const d of model.purchases) purchasePaid.set(d.txnId, Decimal.min(money(d.cash), money(d.total)))
  const unallocated = new Map<number, Decimal>()
  for (const p of [...model.paymentsIn, ...model.paymentsOut]) unallocated.set(p.txnId, money(p.amount))

  for (const a of plan.paymentAllocs) {
    const paid = salePaid.has(a.docTxn) ? salePaid : purchasePaid
    paid.set(a.docTxn, (paid.get(a.docTxn) ?? D0).plus(a.amount))
    unallocated.set(a.sourceTxn, (unallocated.get(a.sourceTxn) ?? D0).minus(a.amount))
  }
  for (const a of plan.noteAllocs) {
    const paid = salePaid.has(a.docTxn) ? salePaid : purchasePaid
    paid.set(a.docTxn, (paid.get(a.docTxn) ?? D0).plus(a.amount))
  }

  let spreadIn = D0, spreadOut = D0
  if (spread) {
    const run = (docs: HistoryDoc[], payments: HistoryPayment[], paid: Map<number, Decimal>) => {
      let total = D0
      const parties = new Set(payments.map((p) => p.partyId).filter((x): x is number => x !== null))
      for (const party of parties) {
        const pays = payments.filter((p) => p.partyId === party).sort(byDate)
          .map((p) => ({ id: String(p.txnId), free: Decimal.max(D0, unallocated.get(p.txnId)!.minus(plan.reservedPayment.get(p.txnId) ?? D0)) }))
          .filter((p) => p.free.greaterThan(0))
        if (pays.length === 0) continue
        const open = docs.filter((d) => d.partyId === party).sort(byDate)
          .map((d) => ({ id: String(d.txnId), due: money(d.total).minus(paid.get(d.txnId) ?? D0) })).filter((d) => d.due.greaterThan(0))
        const r = spreadAdvances(pays, open)
        for (const a of r.allocations) {
          paid.set(Number(a.docId), paid.get(Number(a.docId))!.plus(a.amount))
          unallocated.set(Number(a.paymentId), unallocated.get(Number(a.paymentId))!.minus(a.amount))
          total = total.plus(a.amount)
        }
      }
      return total
    }
    spreadIn = run(model.sales, model.paymentsIn, salePaid)
    spreadOut = run(model.purchases, model.paymentsOut, purchasePaid)
  }
  return { plan, salePaid, purchasePaid, unallocated, spreadIn, spreadOut }
}

/** Invoice or purchase status for a total and what has been paid against it. */
export const paidStatus = (total: Decimal.Value, paid: Decimal.Value) => invoiceStatus(total, paid)
