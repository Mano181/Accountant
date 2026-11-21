'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { partyPaymentSchema } from '@/lib/schemas/payment'
import { type ActionState, actionError, fieldErrorsFrom } from '@/lib/action-result'
import { money } from '@/lib/gst'
import { allocateInOrder } from '@/lib/allocation'
import { recalcInvoice } from '@/lib/recalc'

/**
 * Create a payment with optional inline allocation.
 * Parses `alloc_<invoiceId>` form fields for per-invoice amounts.
 * If no allocations specified, creates an advance (unallocated) payment.
 */
export async function createPaymentAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business } = await requireBusiness()

  const raw = Object.fromEntries(formData)
  const parsed = partyPaymentSchema.safeParse(raw)
  if (!parsed.success) {
    return actionError('Please correct the highlighted fields.', fieldErrorsFrom(parsed.error))
  }

  const d = parsed.data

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

  const allocTotal = inlineAllocations.reduce((s, a) => s + a.amount, 0)
  if (allocTotal > d.amount + 0.01) {
    return actionError('Allocations exceed the payment amount.')
  }

  // If autoAllocate flag is set and no inline allocations, do oldest-first
  const autoAllocate = formData.get('autoAllocate') === '1'

  await prisma.$transaction(async (tx) => {
    const payment = await tx.payment.create({
      data: {
        businessId: business.id,
        partyId: d.partyId,
        date: d.date,
        amount: String(d.amount),
        mode: d.mode,
        reference: d.reference ?? null,
      },
    })

    if (inlineAllocations.length > 0) {
      // Use explicit allocations from form — verify each invoice belongs to this business
      for (const alloc of inlineAllocations) {
        const inv = await tx.invoice.findFirst({
          where: { id: alloc.invoiceId, businessId: business.id, status: { notIn: ['PAID', 'CANCELLED'] } },
          select: { id: true },
        })
        if (!inv) continue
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
  })

  revalidatePath('/payments')
  revalidatePath('/receivables')
  redirect('/payments')
}

export async function deletePaymentAction(formData: FormData) {
  const { business } = await requireBusiness()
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

    // Recalc each affected invoice
    for (const invoiceId of invoiceIds) {
      await recalcInvoice(tx, invoiceId)
    }
  })

  revalidatePath('/payments')
  revalidatePath('/receivables')
  redirect('/payments')
}
