import Decimal from 'decimal.js'
import type { ChequeStatus, PaymentMode, Prisma } from '@prisma/client'
import { accountForMode } from './accounts'
import { money } from './gst'
import { postSource } from './ledger'
import { recalcInvoice, recalcPurchase } from './recalc'
import type { EditPaymentInput } from './schemas/payment'

type Tx = Prisma.TransactionClient

/** 'in' is a customer payment, 'out' a payment to a supplier. */
export type PaymentKind = 'in' | 'out'

/**
 * Share a changed amount over the bills the payment already settles: each keeps what it had while
 * the money lasts (so a cut comes off the last one), then any extra fills what is still due on them.
 * Whatever is left over stays with the party as an advance.
 */
export function refitAllocations(bills: { amount: Decimal; due: Decimal }[], settles: Decimal): Decimal[] {
  let left = settles
  const take = (want: Decimal) => {
    const got = Decimal.max(Decimal.min(want, left), 0)
    left = left.minus(got)
    return got
  }
  const kept = bills.map((b) => take(b.amount))
  return kept.map((k, i) => k.plus(take(bills[i].due)))
}

/** The account to post to: the one chosen, else by mode. An unchanged mode with no choice offered stays put. */
async function accountAfterEdit(tx: Tx, businessId: string, was: { mode: PaymentMode; accountId: string | null }, d: EditPaymentInput) {
  if (d.accountId === undefined && d.mode === was.mode && was.accountId) return was.accountId
  return accountForMode(tx, businessId, d.mode, d.accountId)
}

/** A payment that stays a cheque keeps its status; one that becomes a cheque starts over; others have none. */
function chequeAfterEdit(was: { mode: PaymentMode; chequeStatus: ChequeStatus | null }, mode: PaymentMode, start: ChequeStatus) {
  if (mode !== 'CHEQUE') return null
  return was.mode === 'CHEQUE' ? was.chequeStatus : start
}

/**
 * Rewrite one payment inside the caller's transaction: its fields, what it settles (only when the
 * amount changed), the bills' paid amounts and its ledger entry. The caller has checked the owner,
 * the books lock and that it is not a write-off.
 */
export async function editPaymentTx(tx: Tx, businessId: string, kind: PaymentKind, id: string, d: EditPaymentInput) {
  const amount = money(d.amount)
  const reference = d.reference || null

  if (kind === 'in') {
    const was = await tx.payment.findFirstOrThrow({ where: { id, businessId } })
    await tx.payment.update({
      where: { id },
      data: {
        date: d.date, amount: amount.toFixed(2), mode: d.mode, reference,
        accountId: await accountAfterEdit(tx, businessId, was, d),
        chequeStatus: chequeAfterEdit(was, d.mode, 'RECEIVED'),
      },
    })
    if (!amount.equals(money(was.amount))) {
      // Locked first, so a payment recorded at the same moment can't settle the same due
      await tx.$queryRaw`SELECT i.id FROM "Invoice" i JOIN "PaymentAllocation" a ON a."invoiceId" = i.id WHERE a."paymentId" = ${id} ORDER BY i.id FOR UPDATE OF i`
      const allocs = await tx.paymentAllocation.findMany({ where: { paymentId: id }, include: { invoice: true }, orderBy: [{ invoice: { date: 'asc' } }, { invoice: { createdAt: 'asc' } }] })
      const fit = refitAllocations(allocs.map((a) => ({ amount: money(a.amount), due: money(a.invoice.total).minus(money(a.invoice.amountPaid)) })), amount)
      for (const [i, a] of allocs.entries()) {
        if (fit[i].isZero()) await tx.paymentAllocation.delete({ where: { id: a.id } })
        else await tx.paymentAllocation.update({ where: { id: a.id }, data: { amount: fit[i].toFixed(2) } })
        await recalcInvoice(tx, a.invoiceId)
      }
    }
    await postSource(tx, businessId, 'PAYMENT', id)
    return
  }

  const was = await tx.purchasePayment.findFirstOrThrow({ where: { id, businessId } })
  await tx.purchasePayment.update({
    where: { id },
    data: {
      date: d.date, amount: amount.toFixed(2), mode: d.mode, reference,
      accountId: await accountAfterEdit(tx, businessId, was, d),
      chequeStatus: chequeAfterEdit(was, d.mode, 'ISSUED'),
      chequeNo: d.mode === 'CHEQUE' ? reference : null,
    },
  })
  if (!amount.equals(money(was.amount))) {
    await tx.$queryRaw`SELECT p.id FROM "Purchase" p JOIN "PurchasePaymentAllocation" a ON a."purchaseId" = p.id WHERE a."paymentId" = ${id} ORDER BY p.id FOR UPDATE OF p`
    const allocs = await tx.purchasePaymentAllocation.findMany({ where: { paymentId: id }, include: { purchase: true }, orderBy: [{ purchase: { date: 'asc' } }, { purchase: { createdAt: 'asc' } }] })
    // A supplier's discount settles bills too, and is not changed here
    const fit = refitAllocations(allocs.map((a) => ({ amount: money(a.amount), due: money(a.purchase.total).minus(money(a.purchase.amountPaid)) })), amount.plus(money(was.discount)))
    for (const [i, a] of allocs.entries()) {
      if (fit[i].isZero()) await tx.purchasePaymentAllocation.delete({ where: { id: a.id } })
      else await tx.purchasePaymentAllocation.update({ where: { id: a.id }, data: { amount: fit[i].toFixed(2) } })
      await recalcPurchase(tx, a.purchaseId)
    }
  }
  await postSource(tx, businessId, 'PURCHASE_PAYMENT', id)
}
