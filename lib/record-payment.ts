import Decimal from 'decimal.js'
import type { Prisma, PaymentMode } from '@prisma/client'
import { accountForMode, paymentPosting } from './accounts'
import { money } from './gst'
import { postSource } from './ledger'
import { recalcInvoice, recalcPurchase } from './recalc'
import { supplierCheque, splitsTotal, type PaymentSplit } from './schemas/payment'
import { allocateInOrder } from './allocation'

type Tx = Prisma.TransactionClient

/** A payment can't be recorded: the document is gone, cancelled or already settled. */
export class PaymentError extends Error {}

export interface PaymentInput {
  businessId: string
  date: Date
  amount: number | string
  mode: PaymentMode
  reference?: string | null
  /** Money account chosen on the form; blank means automatic (by mode). */
  accountId?: string | null
}

/**
 * Record a customer payment against one invoice, inside the caller's transaction: the payment,
 * its allocation (capped at what is due; the excess stays unallocated), the invoice recalc and
 * the ledger entry. Used by the invoice page's "Record payment" and by "Received now" on a new
 * invoice, so both behave identically (a cheque starts RECEIVED and is not money until cleared).
 */
export async function recordInvoicePaymentTx(tx: Tx, invoiceId: string, p: PaymentInput) {
  // Read inside the transaction so concurrent payments can't both see the same due
  const invoice = await tx.invoice.findFirst({ where: { id: invoiceId, businessId: p.businessId } })
  if (!invoice) throw new PaymentError('That invoice no longer exists.')
  if (invoice.status === 'CANCELLED') throw new PaymentError('This invoice is cancelled.')
  const due = money(invoice.total).minus(money(invoice.amountPaid))
  if (due.lessThanOrEqualTo(0)) throw new PaymentError('This invoice is already settled.')

  const allocAmt = Decimal.min(money(p.amount), due)

  const payment = await tx.payment.create({
    data: {
      businessId: p.businessId,
      partyId: invoice.partyId ?? null,
      date: p.date,
      amount: String(p.amount),
      mode: p.mode,
      ...(await paymentPosting(tx, p.businessId, p.mode, p.accountId)),
      reference: p.reference ?? null,
    },
  })
  await tx.paymentAllocation.create({
    data: { paymentId: payment.id, invoiceId, amount: allocAmt.toFixed(2) },
  })
  await recalcInvoice(tx, invoiceId)
  await postSource(tx, p.businessId, 'PAYMENT', payment.id)
  return { paymentId: payment.id, allocated: allocAmt }
}

/**
 * The supplier-side twin: pay one purchase bill inside the caller's transaction. A cheque to a
 * supplier is ISSUED until it clears. Returns null when the bill is missing or already settled.
 */
export async function recordPurchasePaymentTx(tx: Tx, purchaseId: string, p: PaymentInput) {
  const purchase = await tx.purchase.findFirst({ where: { id: purchaseId, businessId: p.businessId } })
  if (!purchase) return null
  const due = money(purchase.total).minus(money(purchase.amountPaid))
  if (due.lessThanOrEqualTo(0)) return null

  const allocAmt = Decimal.min(money(p.amount), due)

  const payment = await tx.purchasePayment.create({
    data: {
      businessId: p.businessId,
      partyId: purchase.partyId,
      date: p.date,
      amount: String(p.amount),
      mode: p.mode,
      accountId: await accountForMode(tx, p.businessId, p.mode, p.accountId),
      reference: p.reference ?? null,
      ...supplierCheque(p.mode, p.reference),
    },
  })
  await tx.purchasePaymentAllocation.create({
    data: { paymentId: payment.id, purchaseId, amount: allocAmt.toFixed(2) },
  })
  await recalcPurchase(tx, purchaseId)
  await postSource(tx, p.businessId, 'PURCHASE_PAYMENT', payment.id)
  return { paymentId: payment.id, allocated: allocAmt }
}

type SplitBase = Pick<PaymentInput, 'businessId' | 'date'>

/**
 * Record one payment per split line against one invoice, in order, inside the caller's
 * transaction. With `strict`, lines that together exceed the due are refused before anything is
 * written (the single-payment path keeps its old behaviour: the excess stays unallocated).
 */
export async function recordInvoiceSplitsTx(tx: Tx, invoiceId: string, base: SplitBase, splits: PaymentSplit[], strict = true) {
  if (strict) {
    const invoice = await tx.invoice.findFirst({ where: { id: invoiceId, businessId: base.businessId } })
    if (!invoice) throw new PaymentError('That invoice no longer exists.')
    const due = money(invoice.total).minus(money(invoice.amountPaid))
    const sum = splitsTotal(splits)
    if (sum.greaterThan(due)) throw new PaymentError(`The payment lines add up to ₹${sum.toFixed(2)}, more than the ₹${due.toFixed(2)} due.`)
  }
  const ids: string[] = []
  for (const s of splits) {
    const r = await recordInvoicePaymentTx(tx, invoiceId, { ...base, amount: money(s.amount).toFixed(2), mode: s.mode, reference: s.reference, accountId: s.accountId })
    ids.push(r.paymentId)
  }
  return ids
}

/** The supplier twin of `recordInvoiceSplitsTx`. */
export async function recordPurchaseSplitsTx(tx: Tx, purchaseId: string, base: SplitBase, splits: PaymentSplit[], strict = true) {
  if (strict) {
    const purchase = await tx.purchase.findFirst({ where: { id: purchaseId, businessId: base.businessId } })
    if (!purchase) throw new PaymentError('That purchase no longer exists.')
    const due = money(purchase.total).minus(money(purchase.amountPaid))
    const sum = splitsTotal(splits)
    if (sum.greaterThan(due)) throw new PaymentError(`The payment lines add up to ₹${sum.toFixed(2)}, more than the ₹${due.toFixed(2)} due.`)
  }
  const ids: string[] = []
  for (const s of splits) {
    const r = await recordPurchasePaymentTx(tx, purchaseId, { ...base, amount: money(s.amount).toFixed(2), mode: s.mode, reference: s.reference, accountId: s.accountId })
    if (r) ids.push(r.paymentId)
  }
  return ids
}

/**
 * Party-level customer payment of one split line: the party's open invoices are read fresh
 * (earlier lines of the same payment have already been recalculated) and settled oldest-first.
 * The caller has locked the open invoices. Returns the invoices touched.
 */
export async function allocatePartyPaymentTx(tx: Tx, businessId: string, partyId: string, date: Date, s: PaymentSplit) {
  const open = await tx.invoice.findMany({
    where: { partyId, businessId, status: { notIn: ['PAID', 'CANCELLED'] } },
    orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
  })
  const docs = open.map((inv) => ({ id: inv.id, due: money(inv.total).minus(money(inv.amountPaid)) }))
  const { allocations } = allocateInOrder(docs, money(s.amount))
  const payment = await tx.payment.create({
    data: {
      businessId,
      partyId,
      date,
      amount: money(s.amount).toFixed(2),
      mode: s.mode,
      ...(await paymentPosting(tx, businessId, s.mode, s.accountId)),
      reference: s.reference ?? null,
    },
  })
  for (const alloc of allocations) {
    await tx.paymentAllocation.create({ data: { paymentId: payment.id, invoiceId: alloc.id, amount: alloc.amount.toFixed(2) } })
    await recalcInvoice(tx, alloc.id)
  }
  await postSource(tx, businessId, 'PAYMENT', payment.id)
  return allocations.map((a) => a.id)
}

/** The supplier twin of `allocatePartyPaymentTx`; a supplier discount settles bills too but moves no money. */
export async function allocateSupplierPaymentTx(tx: Tx, businessId: string, partyId: string, date: Date, s: PaymentSplit, discount?: Decimal) {
  const open = await tx.purchase.findMany({
    where: { partyId, businessId, status: { notIn: ['PAID', 'CANCELLED'] } },
    orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
  })
  const docs = open.map((p) => ({ id: p.id, due: money(p.total).minus(money(p.amountPaid)) }))
  const disc = discount ?? new Decimal(0)
  const { allocations } = allocateInOrder(docs, money(s.amount).plus(disc))
  const payment = await tx.purchasePayment.create({
    data: {
      businessId,
      partyId,
      date,
      amount: money(s.amount).toFixed(2),
      discount: disc.toFixed(2),
      mode: s.mode,
      accountId: await accountForMode(tx, businessId, s.mode, s.accountId),
      reference: s.reference ?? null,
      ...supplierCheque(s.mode, s.reference),
    },
  })
  for (const alloc of allocations) {
    await tx.purchasePaymentAllocation.create({ data: { paymentId: payment.id, purchaseId: alloc.id, amount: alloc.amount.toFixed(2) } })
    await recalcPurchase(tx, alloc.id)
  }
  await postSource(tx, businessId, 'PURCHASE_PAYMENT', payment.id)
  return allocations.map((a) => a.id)
}
