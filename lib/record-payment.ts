import Decimal from 'decimal.js'
import type { Prisma, PaymentMode } from '@prisma/client'
import { accountForMode, paymentPosting } from './accounts'
import { money } from './gst'
import { postSource } from './ledger'
import { recalcInvoice, recalcPurchase } from './recalc'
import { supplierCheque } from './schemas/payment'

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
