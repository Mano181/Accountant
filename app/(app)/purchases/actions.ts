'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import Decimal from 'decimal.js'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { purchaseSchema, purchasePaymentSchema, supplierPaymentSchema } from '@/lib/schemas/purchase'
import { type ActionState, actionError, fieldErrorsFrom } from '@/lib/action-result'
import { computeInvoice, isInterState, money } from '@/lib/gst'
import { allocateInOrder } from '@/lib/allocation'
import { recalcPurchase, recalcDebitNote } from '@/lib/recalc'

export async function createPurchaseAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business } = await requireBusiness()

  const raw = Object.fromEntries(formData)
  const parsed = purchaseSchema.safeParse(raw)
  if (!parsed.success) {
    return actionError(
      'Please correct the highlighted fields.',
      fieldErrorsFrom(parsed.error),
    )
  }

  const d = parsed.data

  const supplier = await prisma.party.findFirst({
    where: { id: d.partyId, businessId: business.id },
  })
  if (!supplier) {
    return actionError('Select a valid supplier.', { partyId: 'Choose a supplier' })
  }

  const existing = await prisma.purchase.findFirst({
    where: { partyId: d.partyId, billNo: d.billNo, businessId: business.id },
  })
  if (existing) {
    return actionError('This supplier bill is already recorded.', {
      billNo: 'You have already entered this bill number for this supplier',
    })
  }

  const itemIds = d.lines.map((l) => l.itemId).filter(Boolean) as string[]
  if (itemIds.length > 0) {
    const items = await prisma.item.findMany({
      where: { id: { in: itemIds }, businessId: business.id },
    })
    if (items.length !== new Set(itemIds).size) {
      return actionError('One of the selected items no longer exists.')
    }
  }

  const interState = isInterState(business.stateCode, supplier.stateCode ?? business.stateCode)
  const totals = computeInvoice(
    d.lines.map((l) => ({
      qty: l.qty,
      rate: l.rate,
      discountPct: 0,
      gstRatePct: l.gstRatePct,
    })),
    interState,
  )

  let purchaseId = ''

  await prisma.$transaction(async (tx) => {
    const purchase = await tx.purchase.create({
      data: {
        businessId: business.id,
        partyId: d.partyId,
        billNo: d.billNo,
        isInterState: interState,
        date: d.date,
        dueDate: d.dueDate ?? null,
        subTotal: totals.subTotal.toString(),
        cgstAmt: totals.cgstAmt.toString(),
        sgstAmt: totals.sgstAmt.toString(),
        igstAmt: totals.igstAmt.toString(),
        roundOff: totals.roundOff.toString(),
        total: totals.total.toString(),
        amountPaid: '0',
        status: 'UNPAID',
        notes: d.notes ?? null,
        lines: {
          create: d.lines.map((line, i) => ({
            itemId: line.itemId ?? null,
            description: line.description,
            hsnCode: line.hsnCode ?? null,
            qty: String(line.qty),
            unit: line.unit,
            rate: String(line.rate),
            gstRatePct: String(line.gstRatePct),
            taxableValue: totals.lines[i].taxableValue.toString(),
            cgstAmt: totals.lines[i].cgstAmt.toString(),
            sgstAmt: totals.lines[i].sgstAmt.toString(),
            igstAmt: totals.lines[i].igstAmt.toString(),
            lineTotal: totals.lines[i].lineTotal.toString(),
          })),
        },
      },
    })

    purchaseId = purchase.id

    for (let i = 0; i < d.lines.length; i++) {
      const line = d.lines[i]
      if (!line.itemId) continue

      const item = await tx.item.findUniqueOrThrow({ where: { id: line.itemId } })
      const onHand = Math.max(Number(item.stockQty), 0)
      const currentCost = item.purchasePrice

      let cost: Decimal
      if (currentCost === null || onHand === 0) {
        cost = money(line.rate)
      } else {
        cost = money((onHand * Number(currentCost) + line.qty * line.rate) / (onHand + line.qty))
      }

      await tx.stockLedger.create({
        data: {
          businessId: business.id,
          itemId: line.itemId,
          date: d.date,
          qtyDelta: String(line.qty),
          reason: 'PURCHASE',
          refType: 'PURCHASE',
          refId: purchase.id,
        },
      })

      await tx.item.update({
        where: { id: line.itemId },
        data: {
          stockQty: { increment: line.qty },
          purchasePrice: cost.toString(),
        },
      })
    }
  })

  revalidatePath('/purchases')
  revalidatePath('/items')
  revalidatePath('/dashboard')
  redirect(`/purchases/${purchaseId}`)
}

/** Record payment from purchase detail page. */
export async function recordPurchasePaymentAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business } = await requireBusiness()

  const raw = Object.fromEntries(formData)
  const parsed = purchasePaymentSchema.safeParse(raw)
  if (!parsed.success) {
    return actionError(
      'Please correct the highlighted fields.',
      fieldErrorsFrom(parsed.error),
    )
  }

  const d = parsed.data

  const purchaseCheck = await prisma.purchase.findFirst({
    where: { id: d.purchaseId, businessId: business.id },
    select: { id: true },
  })
  if (!purchaseCheck) return actionError('That purchase no longer exists.')

  await prisma.$transaction(async (tx) => {
    // Re-fetch inside transaction to avoid race condition
    const purchase = await tx.purchase.findFirst({
      where: { id: d.purchaseId, businessId: business.id },
    })
    if (!purchase) return
    const due = money(purchase.total).minus(money(purchase.amountPaid))
    if (due.lessThanOrEqualTo(0)) return

    const allocAmt = Decimal.min(money(d.amount), due)

    const payment = await tx.purchasePayment.create({
      data: {
        businessId: business.id,
        partyId: purchase.partyId,
        date: d.date,
        amount: String(d.amount),
        mode: d.mode,
        reference: d.reference ?? null,
      },
    })

    await tx.purchasePaymentAllocation.create({
      data: {
        paymentId: payment.id,
        purchaseId: d.purchaseId,
        amount: allocAmt.toFixed(2),
      },
    })

    await recalcPurchase(tx, d.purchaseId)
  })

  return { status: 'success', message: 'Payment recorded.' }
}

/** Pay supplier — auto-allocate oldest-first, excess stays unallocated. */
export async function paySupplierAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business } = await requireBusiness()

  const raw = Object.fromEntries(formData)
  const parsed = supplierPaymentSchema.safeParse(raw)
  if (!parsed.success) {
    return actionError(
      'Please correct the highlighted fields.',
      fieldErrorsFrom(parsed.error),
    )
  }

  const d = parsed.data

  const party = await prisma.party.findFirst({
    where: { id: d.partyId, businessId: business.id },
  })
  if (!party) return actionError('That supplier no longer exists.')

  const openPurchases = await prisma.purchase.findMany({
    where: { partyId: d.partyId, businessId: business.id, status: { notIn: ['PAID', 'CANCELLED'] } },
    orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
  })

  const docs = openPurchases.map((p) => ({
    id: p.id,
    due: money(p.total).minus(money(p.amountPaid)),
  }))

  const { allocations } = allocateInOrder(docs, money(d.amount))

  await prisma.$transaction(async (tx) => {
    const payment = await tx.purchasePayment.create({
      data: {
        businessId: business.id,
        partyId: d.partyId,
        date: d.date,
        amount: String(d.amount),
        mode: d.mode,
        reference: d.reference ?? null,
      },
    })

    for (const alloc of allocations) {
      await tx.purchasePaymentAllocation.create({
        data: {
          paymentId: payment.id,
          purchaseId: alloc.id,
          amount: alloc.amount.toFixed(2),
        },
      })
      await recalcPurchase(tx, alloc.id)
    }
  })

  const n = allocations.length
  return { status: 'success', message: `Payment recorded against ${n} bill${n === 1 ? '' : 's'}.` }
}

export async function updatePurchaseAction(
  purchaseId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business } = await requireBusiness()

  const raw = Object.fromEntries(formData)
  const parsed = purchaseSchema.safeParse(raw)
  if (!parsed.success) {
    return actionError('Please correct the highlighted fields.', fieldErrorsFrom(parsed.error))
  }

  const d = parsed.data

  const existing = await prisma.purchase.findFirst({
    where: { id: purchaseId, businessId: business.id },
    include: { lines: true },
  })
  if (!existing) return actionError('Purchase not found.')

  const supplier = await prisma.party.findFirst({ where: { id: d.partyId, businessId: business.id } })
  if (!supplier) return actionError('Select a valid supplier.', { partyId: 'Choose a supplier' })

  // Duplicate billNo check (excluding this purchase)
  const duplicate = await prisma.purchase.findFirst({
    where: { partyId: d.partyId, billNo: d.billNo, businessId: business.id, id: { not: purchaseId } },
  })
  if (duplicate) {
    return actionError('This bill number already exists for this supplier.', {
      billNo: 'You have already entered this bill number for this supplier',
    })
  }

  const itemIds = d.lines.map((l) => l.itemId).filter(Boolean) as string[]
  if (itemIds.length > 0) {
    const items = await prisma.item.findMany({ where: { id: { in: itemIds }, businessId: business.id } })
    if (items.length !== new Set(itemIds).size) {
      return actionError('One of the selected items no longer exists.')
    }
  }

  const interState = isInterState(business.stateCode, supplier.stateCode ?? business.stateCode)
  const totals = computeInvoice(
    d.lines.map((l) => ({ qty: l.qty, rate: l.rate, discountPct: 0, gstRatePct: l.gstRatePct })),
    interState,
  )

  await prisma.$transaction(async (tx) => {
    // Reverse stock for old lines
    for (const line of existing.lines) {
      if (!line.itemId) continue
      await tx.stockLedger.create({
        data: {
          businessId: business.id,
          itemId: line.itemId,
          date: new Date(),
          qtyDelta: new Decimal(line.qty).negated().toString(),
          reason: 'ADJUSTMENT',
          refType: 'PURCHASE_EDITED',
          refId: purchaseId,
        },
      })
      await tx.item.update({
        where: { id: line.itemId },
        data: { stockQty: { decrement: Number(line.qty) } },
      })
    }

    // Delete old lines
    await tx.purchaseLine.deleteMany({ where: { purchaseId } })

    // Create new lines + stock entries
    for (let i = 0; i < d.lines.length; i++) {
      const line = d.lines[i]
      await tx.purchaseLine.create({
        data: {
          purchaseId,
          itemId: line.itemId ?? null,
          description: line.description,
          hsnCode: line.hsnCode ?? null,
          qty: String(line.qty),
          unit: line.unit,
          rate: String(line.rate),
          gstRatePct: String(line.gstRatePct),
          taxableValue: totals.lines[i].taxableValue.toString(),
          cgstAmt: totals.lines[i].cgstAmt.toString(),
          sgstAmt: totals.lines[i].sgstAmt.toString(),
          igstAmt: totals.lines[i].igstAmt.toString(),
          lineTotal: totals.lines[i].lineTotal.toString(),
        },
      })

      if (line.itemId) {
        const item = await tx.item.findUniqueOrThrow({ where: { id: line.itemId } })
        const onHand = Math.max(Number(item.stockQty), 0)
        const cost =
          item.purchasePrice === null || onHand === 0
            ? money(line.rate)
            : money((onHand * Number(item.purchasePrice) + line.qty * line.rate) / (onHand + line.qty))

        await tx.stockLedger.create({
          data: {
            businessId: business.id,
            itemId: line.itemId,
            date: d.date,
            qtyDelta: String(line.qty),
            reason: 'PURCHASE',
            refType: 'PURCHASE',
            refId: purchaseId,
          },
        })
        await tx.item.update({
          where: { id: line.itemId },
          data: { stockQty: { increment: line.qty }, purchasePrice: cost.toString() },
        })
      }
    }

    // Update purchase header
    await tx.purchase.update({
      where: { id: purchaseId },
      data: {
        partyId: d.partyId,
        billNo: d.billNo,
        date: d.date,
        dueDate: d.dueDate ?? null,
        isInterState: interState,
        subTotal: totals.subTotal.toString(),
        cgstAmt: totals.cgstAmt.toString(),
        sgstAmt: totals.sgstAmt.toString(),
        igstAmt: totals.igstAmt.toString(),
        roundOff: totals.roundOff.toString(),
        total: totals.total.toString(),
        notes: d.notes ?? null,
      },
    })

    await recalcPurchase(tx, purchaseId)
  })

  revalidatePath('/purchases')
  revalidatePath('/items')
  revalidatePath(`/purchases/${purchaseId}`)
  redirect(`/purchases/${purchaseId}`)
}

export async function deletePurchaseAction(formData: FormData) {
  const { business } = await requireBusiness()
  const purchaseId = formData.get('purchaseId') as string

  const purchase = await prisma.purchase.findFirst({
    where: { id: purchaseId, businessId: business.id },
    include: { lines: true, debitAllocations: true },
  })
  if (!purchase) redirect('/purchases')
  if (purchase.status === 'CANCELLED') redirect(`/purchases/${purchaseId}`)

  await prisma.$transaction(async (tx) => {
    const affectedDebitNoteIds = purchase.debitAllocations.map((a) => a.debitNoteId)

    // Check stock before reversal
    for (const line of purchase.lines) {
      if (!line.itemId) continue
      const item = await tx.item.findUnique({ where: { id: line.itemId } })
      if (item && Number(item.stockQty) - Number(line.qty) < 0) {
        throw new Error(`Cannot cancel: stock for ${item.name} would go negative`)
      }
    }

    // Reverse stock
    for (const line of purchase.lines) {
      if (!line.itemId) continue
      await tx.stockLedger.create({
        data: {
          businessId: business.id,
          itemId: line.itemId,
          date: new Date(),
          qtyDelta: new Decimal(line.qty).negated().toString(),
          reason: 'ADJUSTMENT',
          refType: 'PURCHASE_CANCELLED',
          refId: purchaseId,
        },
      })
      await tx.item.update({
        where: { id: line.itemId },
        data: { stockQty: { decrement: Number(line.qty) } },
      })
    }

    // Remove payment and debit note allocations (freed back to unallocated)
    await tx.purchasePaymentAllocation.deleteMany({ where: { purchaseId } })
    await tx.debitNoteAllocation.deleteMany({ where: { purchaseId } })

    // Soft-cancel: mark as CANCELLED, clear amountPaid
    await tx.purchase.update({
      where: { id: purchaseId },
      data: { status: 'CANCELLED', amountPaid: '0' },
    })

    // Recalc affected debit notes (amountApplied decreased)
    for (const dnId of affectedDebitNoteIds) {
      await recalcDebitNote(tx, dnId)
    }
  })

  revalidatePath('/purchases')
  revalidatePath('/items')
  revalidatePath('/dashboard')
  redirect('/purchases?success=purchase-cancelled')
}
