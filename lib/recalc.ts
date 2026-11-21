import Decimal from 'decimal.js'
import { invoiceStatus, money } from './gst'

/**
 * Recalculation engine for denormalized fields.
 *
 * Every mutation that touches payments, credit notes, or debit notes
 * MUST call the appropriate recalc function so that `amountPaid`,
 * `amountApplied`, and `status` stay consistent with junction rows.
 *
 * All functions accept a Prisma transaction client (`tx`) so they
 * can run inside the same transaction as the mutation.
 */

type Tx = Parameters<Parameters<import('@prisma/client').PrismaClient['$transaction']>[0]>[0]

/** Recalculate invoice.amountPaid and invoice.status from allocations. */
export async function recalcInvoice(tx: Tx, invoiceId: string) {
  const invoice = await tx.invoice.findUniqueOrThrow({
    where: { id: invoiceId },
    select: { total: true },
  })

  const payAlloc = await tx.paymentAllocation.aggregate({
    where: { invoiceId },
    _sum: { amount: true },
  })
  const creditAlloc = await tx.creditNoteAllocation.aggregate({
    where: { invoiceId },
    _sum: { amount: true },
  })

  const settled = money(payAlloc._sum.amount ?? 0).plus(money(creditAlloc._sum.amount ?? 0))
  const amountPaid = Decimal.min(settled, money(invoice.total))
  const status = invoiceStatus(invoice.total, amountPaid)

  await tx.invoice.update({
    where: { id: invoiceId },
    data: { amountPaid: amountPaid.toFixed(2), status },
  })
}

/** Recalculate purchase.amountPaid and purchase.status from allocations. */
export async function recalcPurchase(tx: Tx, purchaseId: string) {
  const purchase = await tx.purchase.findUniqueOrThrow({
    where: { id: purchaseId },
    select: { total: true },
  })

  const payAlloc = await tx.purchasePaymentAllocation.aggregate({
    where: { purchaseId },
    _sum: { amount: true },
  })
  const debitAlloc = await tx.debitNoteAllocation.aggregate({
    where: { purchaseId },
    _sum: { amount: true },
  })

  const settled = money(payAlloc._sum.amount ?? 0).plus(money(debitAlloc._sum.amount ?? 0))
  const amountPaid = Decimal.min(settled, money(purchase.total))
  const status = invoiceStatus(purchase.total, amountPaid)

  await tx.purchase.update({
    where: { id: purchaseId },
    data: { amountPaid: amountPaid.toFixed(2), status },
  })
}

/** Recalculate creditNote.amountApplied and creditNote.status from allocations. */
export async function recalcCreditNote(tx: Tx, creditNoteId: string) {
  const cn = await tx.creditNote.findUniqueOrThrow({
    where: { id: creditNoteId },
    select: { total: true },
  })

  const alloc = await tx.creditNoteAllocation.aggregate({
    where: { creditNoteId },
    _sum: { amount: true },
  })

  const amountApplied = money(alloc._sum.amount ?? 0)
  const total = money(cn.total)
  const status = amountApplied.greaterThanOrEqualTo(total)
    ? 'APPLIED' as const
    : amountApplied.greaterThan(0)
      ? 'PARTIAL' as const
      : 'ISSUED' as const

  await tx.creditNote.update({
    where: { id: creditNoteId },
    data: { amountApplied: amountApplied.toFixed(2), status },
  })
}

/** Recalculate debitNote.amountApplied and debitNote.status from allocations. */
export async function recalcDebitNote(tx: Tx, debitNoteId: string) {
  const dn = await tx.debitNote.findUniqueOrThrow({
    where: { id: debitNoteId },
    select: { total: true },
  })

  const alloc = await tx.debitNoteAllocation.aggregate({
    where: { debitNoteId },
    _sum: { amount: true },
  })

  const amountApplied = money(alloc._sum.amount ?? 0)
  const total = money(dn.total)
  const status = amountApplied.greaterThanOrEqualTo(total)
    ? 'APPLIED' as const
    : amountApplied.greaterThan(0)
      ? 'PARTIAL' as const
      : 'ISSUED' as const

  await tx.debitNote.update({
    where: { id: debitNoteId },
    data: { amountApplied: amountApplied.toFixed(2), status },
  })
}
