'use server'

import { postSource, removeSource } from '@/lib/ledger'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireBusiness } from '@/lib/tenant'
import Decimal from 'decimal.js'
import { prisma } from '@/lib/db'
import { paymentPosting } from '@/lib/accounts'
import { audit } from '@/lib/audit'
import { requireOwnerBusiness } from '@/lib/roles'
import { periodLockError } from '@/lib/period'
import { partyPaymentSchema } from '@/lib/schemas/payment'
import { type ActionState, actionError, fieldErrorsFrom } from '@/lib/action-result'
import { money } from '@/lib/gst'
import { allocateInOrder } from '@/lib/allocation'
import { recalcInvoice } from '@/lib/recalc'

class AllocationError extends Error {}

/**
 * Create a payment with optional inline allocation.
 * Parses `alloc_<invoiceId>` form fields for per-invoice amounts.
 * If no allocations specified, creates an advance (unallocated) payment.
 */
export async function createPaymentAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business, userId } = await requireBusiness()

  const raw = Object.fromEntries(formData)
  const parsed = partyPaymentSchema.safeParse(raw)
  if (!parsed.success) {
    return actionError('Please correct the highlighted fields.', fieldErrorsFrom(parsed.error))
  }

  const d = parsed.data
  const lock = periodLockError(business, d.date)
  if (lock) return actionError(lock)

  const party = await prisma.party.findFirst({ where: { id: d.partyId, businessId: business.id } })
  if (!party) return actionError('Party not found.')

  // Parse inline allocations from form: alloc_<invoiceId> = amount
  const inlineAllocations: { invoiceId: string; amount: number }[] = []
  for (const [key, val] of formData.entries()) {
    if (!key.startsWith('alloc_')) continue
    const amt = Number(val)
    if (!amt || amt <= 0) continue
    inlineAllocations.push({ invoiceId: key.slice(6), amount: amt })
  }

  const allocTotal = inlineAllocations.reduce((s, a) => s.plus(a.amount), new Decimal(0))
  if (allocTotal.greaterThan(money(d.amount))) {
    return actionError('Allocations exceed the payment amount.')
  }

  // If autoAllocate flag is set and no inline allocations, do oldest-first
  const autoAllocate = formData.get('autoAllocate') === '1'

  try {
    await prisma.$transaction(async (tx) => {
      const payment = await tx.payment.create({
        data: {
          businessId: business.id,
          partyId: d.partyId,
          date: d.date,
          amount: String(d.amount),
          mode: d.mode,
          ...(await paymentPosting(tx, business.id, d.mode, (formData.get('accountId') as string | null))),
          reference: d.reference ?? null,
        },
      })

      if (inlineAllocations.length > 0) {
        // Each allocation must be to this party's open invoice, within its remaining due
        for (const alloc of inlineAllocations) {
          const invoice = await tx.invoice.findFirst({
            where: { id: alloc.invoiceId, businessId: business.id, partyId: d.partyId, status: { not: 'CANCELLED' } },
            select: { id: true, total: true, amountPaid: true },
          })
          if (!invoice) throw new AllocationError('One of the invoices is not open for this party.')
          const due = money(invoice.total).minus(money(invoice.amountPaid))
          if (money(alloc.amount).greaterThan(due)) {
            throw new AllocationError(`Amount exceeds what is due on a invoice (₹${due.toFixed(2)}).`)
          }
          await tx.paymentAllocation.create({
            data: {
              paymentId: payment.id,
              invoiceId: alloc.invoiceId,
              amount: money(alloc.amount).toFixed(2),
            },
          })
          await recalcInvoice(tx, alloc.invoiceId)
        }
      } else if (autoAllocate) {
        // Auto-allocate oldest-first
        const openInvoices = await tx.invoice.findMany({
          where: { partyId: d.partyId, businessId: business.id, status: { notIn: ['PAID', 'CANCELLED'] } },
          orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
        })
        const docs = openInvoices.map((inv) => ({
          id: inv.id,
          due: money(inv.total).minus(money(inv.amountPaid)),
        }))
        const { allocations } = allocateInOrder(docs, money(d.amount))
        for (const alloc of allocations) {
          await tx.paymentAllocation.create({
            data: {
              paymentId: payment.id,
              invoiceId: alloc.id,
              amount: alloc.amount.toFixed(2),
            },
          })
          await recalcInvoice(tx, alloc.id)
        }
      }
      // else: no allocations → full amount is advance
      await postSource(tx, business.id, 'PAYMENT', payment.id)
    })
  } catch (err) {
    if (err instanceof AllocationError) return actionError(err.message)
    throw err
  }

  await audit({
    businessId: business.id,
    userId,
    action: 'payment.record',
    entity: 'Party',
    entityId: d.partyId,
    summary: `Recorded payment of ₹${money(d.amount).toFixed(2)} (${d.mode})`,
  })

  revalidatePath('/payments')
  revalidatePath('/receivables')
  // Back to the customer's statement, where the new payment now shows against their dues
  redirect(formData.get('saveAndNew') === '1' ? '/payments/new?success=payment-saved' : `/receivables/${d.partyId}?success=payment-saved`)
}

export async function deletePaymentAction(formData: FormData) {
  const { business, userId } = await requireOwnerBusiness()
  const id = String(formData.get('id'))

  // Get affected invoices before deletion
  const allocations = await prisma.paymentAllocation.findMany({
    where: { payment: { id, businessId: business.id } },
    select: { invoiceId: true },
  })
  const invoiceIds = allocations.map((a) => a.invoiceId)

  await prisma.$transaction(async (tx) => {
    // Delete cascades PaymentAllocation rows
    await tx.payment.deleteMany({ where: { id, businessId: business.id } })
    await removeSource(tx, business.id, 'PAYMENT', id)

    // Recalc each affected invoice
    for (const invoiceId of invoiceIds) {
      await recalcInvoice(tx, invoiceId)
    }
  })

  await audit({
    businessId: business.id,
    userId,
    action: 'payment.delete',
    entity: 'Payment',
    entityId: id,
    summary: `Deleted a customer payment`,
  })

  revalidatePath('/payments')
  revalidatePath('/receivables')
  redirect('/payments')
}
