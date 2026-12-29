'use server'

import { postSource, removeSource } from '@/lib/ledger'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireBusiness } from '@/lib/tenant'
import Decimal from 'decimal.js'
import { prisma } from '@/lib/db'
import { accountForMode } from '@/lib/accounts'
import { audit } from '@/lib/audit'
import { requireOwnerBusiness } from '@/lib/roles'
import { periodLockError } from '@/lib/period'
import { partyPaymentSchema, discountSchema, supplierCheque, readSplits, describeSplits, type PaymentSplit } from '@/lib/schemas/payment'
import { type ActionState, actionError, fieldErrorsFrom } from '@/lib/action-result'
import { money } from '@/lib/gst'
import { recalcPurchase } from '@/lib/recalc'
import { allocateSupplierPaymentTx } from '@/lib/record-payment'

class AllocationError extends Error {}

/**
 * Create a purchase payment with optional inline allocation.
 * Parses `alloc_<purchaseId>` form fields for per-purchase amounts.
 */
export async function createPurchasePaymentAction(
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

  // Parse inline allocations: alloc_<purchaseId> = amount
  const inlineAllocations: { purchaseId: string; amount: number }[] = []
  for (const [key, val] of formData.entries()) {
    if (!key.startsWith('alloc_')) continue
    const amt = Number(val)
    if (!amt || amt <= 0) continue
    inlineAllocations.push({ purchaseId: key.slice(6), amount: amt })
  }

  // A discount the supplier allows settles bills like cash does, but no money moves for it
  const discountParsed = discountSchema.safeParse(formData.get('discount') ?? 0)
  if (!discountParsed.success) return actionError('Enter a valid discount.', { discount: 'Enter an amount, or leave it empty' })
  const discount = money(discountParsed.data)
  const settles = money(d.amount).plus(discount)

  const allocTotal = inlineAllocations.reduce((s, a) => s.plus(a.amount), new Decimal(0))
  if (allocTotal.greaterThan(settles)) {
    return actionError('Allocations exceed the payment amount plus discount.')
  }

  const autoAllocate = formData.get('autoAllocate') === '1'

  const splits: PaymentSplit[] = read.splits ?? [{ mode: d.mode, amount: d.amount, reference: d.reference, accountId: (formData.get('accountId') as string | null) || undefined }]

  try {
    await prisma.$transaction(async (tx) => {
      if (inlineAllocations.length === 0 && autoAllocate) {
        // Oldest-first, one line at a time. The discount rides on the first line.
        for (const [i, sp] of splits.entries()) {
          await allocateSupplierPaymentTx(tx, business.id, d.partyId, d.date, sp, i === 0 ? discount : undefined)
        }
        return
      }

      // One payment per mode line (the discount sits on the first); `left` is what each can still settle
      const payments: { id: string; left: Decimal }[] = []
      for (const [i, sp] of splits.entries()) {
        const disc = i === 0 ? discount : new Decimal(0)
        const payment = await tx.purchasePayment.create({
          data: {
            businessId: business.id,
            partyId: d.partyId,
            date: d.date,
            amount: money(sp.amount).toFixed(2),
            discount: disc.toFixed(2),
            mode: sp.mode,
            accountId: await accountForMode(tx, business.id, sp.mode, sp.accountId),
            reference: sp.reference ?? null,
            ...supplierCheque(sp.mode, sp.reference),
          },
        })
        payments.push({ id: payment.id, left: money(sp.amount).plus(disc) })
      }

      // Each allocation must be to this party's open bill, within its remaining due; it is taken
      // from the payment lines in order.
      let pi = 0
      for (const alloc of inlineAllocations) {
        const purchase = await tx.purchase.findFirst({
          where: { id: alloc.purchaseId, businessId: business.id, partyId: d.partyId, status: { not: 'CANCELLED' } },
          select: { id: true, total: true, amountPaid: true },
        })
        if (!purchase) throw new AllocationError('One of the bills is not open for this party.')
        const due = money(purchase.total).minus(money(purchase.amountPaid))
        if (money(alloc.amount).greaterThan(due)) {
          throw new AllocationError(`Amount exceeds what is due on a bill (₹${due.toFixed(2)}).`)
        }
        let need = money(alloc.amount)
        while (need.greaterThan(0) && pi < payments.length) {
          const take = Decimal.min(need, payments[pi].left)
          if (take.greaterThan(0)) {
            await tx.purchasePaymentAllocation.create({
              data: { paymentId: payments[pi].id, purchaseId: alloc.purchaseId, amount: take.toFixed(2) },
            })
            need = need.minus(take)
            payments[pi].left = payments[pi].left.minus(take)
          }
          if (payments[pi].left.lessThanOrEqualTo(0)) pi++
        }
        await recalcPurchase(tx, alloc.purchaseId)
      }
      for (const p of payments) await postSource(tx, business.id, 'PURCHASE_PAYMENT', p.id)
    })
  } catch (err) {
    if (err instanceof AllocationError) return actionError(err.message)
    throw err
  }

  await audit({
    businessId: business.id,
    userId,
    action: 'payment.out',
    entity: 'Party',
    entityId: d.partyId,
    summary: `Paid supplier ₹${money(d.amount).toFixed(2)} (${read.splits ? describeSplits(splits) : d.mode})`,
  })

  revalidatePath('/payment-outs')
  revalidatePath('/payables')
  // Back to the supplier's statement, where the new payment now shows against their dues
  redirect(formData.get('saveAndNew') === '1' ? '/payment-outs/new?success=payment-saved' : `/payables/${d.partyId}?success=payment-saved`)
}

export async function deletePurchasePaymentAction(formData: FormData) {
  const { business, userId } = await requireOwnerBusiness()
  const id = String(formData.get('id'))

  const existing = await prisma.purchasePayment.findFirst({ where: { id, businessId: business.id }, select: { date: true } })
  if (periodLockError(business, existing?.date)) redirect('/payment-outs?error=period-locked')

  // Get affected purchases before deletion
  const allocations = await prisma.purchasePaymentAllocation.findMany({
    where: { payment: { id, businessId: business.id } },
    select: { purchaseId: true },
  })
  const purchaseIds = allocations.map((a) => a.purchaseId)

  await prisma.$transaction(async (tx) => {
    await tx.purchasePayment.deleteMany({ where: { id, businessId: business.id } })
    await removeSource(tx, business.id, 'PURCHASE_PAYMENT', id)

    for (const purchaseId of purchaseIds) {
      await recalcPurchase(tx, purchaseId)
    }
  })

  await audit({
    businessId: business.id,
    userId,
    action: 'payment.out.delete',
    entity: 'PurchasePayment',
    entityId: id,
    summary: `Deleted a supplier payment`,
  })

  revalidatePath('/payment-outs')
  revalidatePath('/payables')
  redirect('/payment-outs')
}
