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
import { partyPaymentSchema, readSplits, describeSplits, type PaymentSplit } from '@/lib/schemas/payment'
import { type ActionState, actionError, fieldErrorsFrom } from '@/lib/action-result'
import { money } from '@/lib/gst'
import { recalcInvoice } from '@/lib/recalc'
import { allocatePartyPaymentTx } from '@/lib/record-payment'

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

  const read = readSplits(Object.fromEntries(formData))
  if (!read.ok) return actionError(read.message, { amount: read.message })
  const parsed = partyPaymentSchema.safeParse(read.raw)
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

  const splits: PaymentSplit[] = read.splits ?? [{ mode: d.mode, amount: d.amount, reference: d.reference, accountId: (formData.get('accountId') as string | null) || undefined }]

  try {
    await prisma.$transaction(async (tx) => {
      if (inlineAllocations.length === 0 && autoAllocate) {
        // Oldest-first, one line at a time (each line sees what the earlier ones settled)
        for (const sp of splits) await allocatePartyPaymentTx(tx, business.id, d.partyId, d.date, sp)
        return
      }

      // One payment per mode line; `left` is how much of each line is still unallocated
      const payments: { id: string; left: Decimal }[] = []
      for (const sp of splits) {
        const payment = await tx.payment.create({
          data: {
            businessId: business.id,
            partyId: d.partyId,
            date: d.date,
            amount: money(sp.amount).toFixed(2),
            mode: sp.mode,
            ...(await paymentPosting(tx, business.id, sp.mode, sp.accountId)),
            reference: sp.reference ?? null,
          },
        })
        payments.push({ id: payment.id, left: money(sp.amount) })
      }

      // Each allocation must be to this party's open invoice, within its remaining due; it is
      // taken from the payment lines in order. Whatever is not allocated stays as advance.
      let pi = 0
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
        let need = money(alloc.amount)
        while (need.greaterThan(0) && pi < payments.length) {
          const take = Decimal.min(need, payments[pi].left)
          if (take.greaterThan(0)) {
            await tx.paymentAllocation.create({
              data: { paymentId: payments[pi].id, invoiceId: alloc.invoiceId, amount: take.toFixed(2) },
            })
            need = need.minus(take)
            payments[pi].left = payments[pi].left.minus(take)
          }
          if (payments[pi].left.lessThanOrEqualTo(0)) pi++
        }
        await recalcInvoice(tx, alloc.invoiceId)
      }
      // else: no allocations → full amount is advance
      for (const p of payments) await postSource(tx, business.id, 'PAYMENT', p.id)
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
    summary: `Recorded payment of ₹${money(d.amount).toFixed(2)} (${read.splits ? describeSplits(splits) : d.mode})`,
  })

  revalidatePath('/payments')
  revalidatePath('/receivables')
  // Back to the customer's statement, where the new payment now shows against their dues
  redirect(formData.get('saveAndNew') === '1' ? '/payments/new?success=payment-saved' : `/receivables/${d.partyId}?success=payment-saved`)
}

export async function deletePaymentAction(formData: FormData) {
  const { business, userId } = await requireOwnerBusiness()
  const id = String(formData.get('id'))

  const existing = await prisma.payment.findFirst({ where: { id, businessId: business.id }, select: { date: true } })
  if (periodLockError(business, existing?.date)) redirect('/payments?error=period-locked')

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
