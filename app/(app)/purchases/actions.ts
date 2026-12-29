'use server'

import { withUnitFactors } from '@/lib/item-units'
import { baseQty } from '@/lib/units'
import { recalcPurchaseOrder } from '@/lib/orders'
import { postSource } from '@/lib/ledger'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import Decimal from 'decimal.js'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { periodLockError } from '@/lib/period'
import { audit } from '@/lib/audit'
import { requireOwnerBusiness, staffEditError } from '@/lib/roles'
import { receiveStock, reverseStock, STOCK_FAMILIES } from '@/lib/stock'
import { todayIST } from '@/lib/dates'
import { purchaseSchema, purchasePaymentSchema, supplierPaymentSchema } from '@/lib/schemas/purchase'
import { readSplits, describeSplits, splitsTotal, type PaymentSplit } from '@/lib/schemas/payment'
import { type ActionState, actionError, fieldErrorsFrom } from '@/lib/action-result'
import { computeInvoice, isInterState, money } from '@/lib/gst'
import { recalcPurchase, recalcDebitNote } from '@/lib/recalc'
import { saveIntent } from '@/lib/save-intent'
import { PaymentError, recordPurchasePaymentTx, recordPurchaseSplitsTx, allocateSupplierPaymentTx } from '@/lib/record-payment'

export async function createPurchaseAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business, userId } = await requireBusiness()

  const raw = Object.fromEntries(formData)
  const parsed = purchaseSchema.safeParse(raw)
  if (!parsed.success) {
    return actionError(
      'Please correct the highlighted fields.',
      fieldErrorsFrom(parsed.error),
    )
  }

  const d = { ...parsed.data, lines: await withUnitFactors(business.id, parsed.data.lines) }
  const lock = periodLockError(business, d.date)
  if (lock) return actionError(lock)

  const supplier = await prisma.party.findFirst({
    where: { id: d.partyId, businessId: business.id },
  })
  if (!supplier) {
    return actionError('Select a valid supplier.', { partyId: 'Choose a supplier' })
  }

  if (d.purchaseOrderId) {
    const order = await prisma.purchaseOrder.findFirst({ where: { id: d.purchaseOrderId, businessId: business.id }, select: { status: true, partyId: true } })
    if (!order) return actionError('That purchase order no longer exists.')
    if (order.status === 'CANCELLED') return actionError('That purchase order is cancelled.')
    if (order.status === 'CLOSED') return actionError('That purchase order is already fully received.')
    if (order.partyId !== d.partyId) return actionError('That purchase order belongs to a different supplier.')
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

  // "Paid now": validated up front so a bad amount writes nothing
  const paidAmount = d.paidNow ? (d.splits ? splitsTotal(d.splits) : new Decimal(d.paidAmount ?? totals.total.toString())) : null
  if (paidAmount) {
    if (!paidAmount.isFinite() || paidAmount.lessThanOrEqualTo(0)) return actionError('Enter the amount paid.', { paidAmount: 'Enter the amount paid' })
    if (paidAmount.greaterThan(totals.total)) return actionError(`Amount paid can't be more than the bill total (₹${totals.total.toFixed(2)}).`, { paidAmount: 'More than the bill total' })
  }
  // One payment line per mode; the legacy single amount/mode fields make a one-line list
  const paidSplits: PaymentSplit[] = !paidAmount ? [] : d.splits ?? [{ mode: d.paidMode ?? 'CASH', amount: Number(paidAmount.toFixed(2)), reference: d.paidReference, accountId: d.paidAccountId }]

  let purchaseId = ''

  await prisma.$transaction(async (tx) => {
    const purchase = await tx.purchase.create({
      data: {
        businessId: business.id,
        createdById: userId,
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
        reverseCharge: d.reverseCharge,
        purchaseOrderId: d.purchaseOrderId ?? null,
        lines: {
          create: d.lines.map((line, i) => ({
            itemId: line.itemId ?? null,
            description: line.description,
            hsnCode: line.hsnCode ?? null,
            qty: String(line.qty),
            unit: line.unit,
            unitFactor: line.unitFactor,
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

      await receiveStock(tx, {
        businessId: business.id,
        itemId: line.itemId,
        qty: baseQty(line),
        rate: new Decimal(line.rate).div(line.unitFactor),
        value: totals.lines[i].taxableValue,
        date: d.date,
        refType: 'PURCHASE',
        refId: purchase.id,
      })
    }
    await postSource(tx, business.id, 'PURCHASE', purchase.id)
    if (d.purchaseOrderId) await recalcPurchaseOrder(tx, d.purchaseOrderId)
    if (paidAmount) {
      await recordPurchaseSplitsTx(tx, purchase.id, { businessId: business.id, date: d.date }, paidSplits)
    }
  })

  await audit({
    businessId: business.id,
    userId,
    action: 'purchase.create',
    entity: 'Purchase',
    entityId: purchaseId,
    summary: `Recorded purchase bill ${d.billNo}`,
  })
  if (paidAmount) {
    await audit({
      businessId: business.id,
      userId,
      action: 'payment.out',
      entity: 'Purchase',
      entityId: purchaseId,
      summary: `Paid ₹${paidAmount.toFixed(2)} against a supplier bill (${d.splits ? describeSplits(paidSplits) : (d.paidMode ?? 'CASH')}) with the bill`,
    })
    revalidatePath('/payment-outs')
    revalidatePath('/payables')
  }

  revalidatePath('/purchases')
  revalidatePath('/items')
  revalidatePath('/dashboard')
  if (saveIntent(formData) === 'new') redirect('/purchases/new?success=purchase-created')
  redirect(`/purchases/${purchaseId}`)
}

/** Record payment from purchase detail page. */
export async function recordPurchasePaymentAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business, userId } = await requireBusiness()

  const read = readSplits(Object.fromEntries(formData))
  if (!read.ok) return actionError(read.message, { amount: read.message })
  const parsed = purchasePaymentSchema.safeParse(read.raw)
  if (!parsed.success) {
    return actionError(
      'Please correct the highlighted fields.',
      fieldErrorsFrom(parsed.error),
    )
  }

  const d = parsed.data
  const lock = periodLockError(business, d.date)
  if (lock) return actionError(lock)

  const purchaseCheck = await prisma.purchase.findFirst({
    where: { id: d.purchaseId, businessId: business.id },
    select: { id: true },
  })
  if (!purchaseCheck) return actionError('That purchase no longer exists.')

  const splits: PaymentSplit[] = read.splits ?? [{ mode: d.mode, amount: d.amount, reference: d.reference, accountId: (formData.get('accountId') as string | null) || undefined }]
  try {
    await prisma.$transaction((tx) =>
      recordPurchaseSplitsTx(tx, d.purchaseId, { businessId: business.id, date: d.date }, splits, read.splits !== null),
    )
  } catch (err) {
    if (err instanceof PaymentError) return actionError(err.message)
    throw err
  }

  await audit({
    businessId: business.id,
    userId,
    action: 'payment.out',
    entity: 'Purchase',
    entityId: d.purchaseId,
    summary: `Paid ₹${money(d.amount).toFixed(2)} against a supplier bill (${read.splits ? describeSplits(splits) : d.mode})`,
  })

  return { status: 'success', message: 'Payment recorded.' }
}

/** Pay several bills in full, in cash, from the purchases list (the supplier twin of `bulkMarkPaidAction`). */
export async function bulkMarkPurchasesPaidAction(formData: FormData) {
  const { business, userId } = await requireBusiness()
  const ids = (formData.getAll('ids') as string[]).filter(Boolean)
  if (!ids.length) redirect('/purchases')

  const today = todayIST()
  let paid = 0

  for (const id of ids) {
    await prisma.$transaction(async (tx) => {
      // Read the due amount inside the transaction so a concurrent payment can't be double-counted
      const bill = await tx.purchase.findFirst({
        where: { id, businessId: business.id, status: { in: ['UNPAID', 'PARTIAL'] } },
        select: { total: true, amountPaid: true },
      })
      if (!bill) return
      const remaining = money(bill.total).minus(money(bill.amountPaid))
      if (remaining.lessThanOrEqualTo(0)) return
      const result = await recordPurchasePaymentTx(tx, id, {
        businessId: business.id,
        date: today,
        amount: remaining.toFixed(2),
        mode: 'CASH',
      })
      if (result) paid++
    })
  }

  await audit({
    businessId: business.id,
    userId,
    action: 'payment.bulk',
    entity: 'Purchase',
    summary: `Marked ${paid} supplier bill${paid === 1 ? '' : 's'} as paid in cash`,
  })

  revalidatePath('/purchases')
  revalidatePath('/payables')
  revalidatePath('/payment-outs')
  revalidatePath('/dashboard')
  redirect('/purchases?success=purchases-marked-paid')
}

/** Pay supplier — auto-allocate oldest-first, excess stays unallocated. */
export async function paySupplierAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business, userId } = await requireBusiness()

  const read = readSplits(Object.fromEntries(formData))
  if (!read.ok) return actionError(read.message, { amount: read.message })
  const parsed = supplierPaymentSchema.safeParse(read.raw)
  if (!parsed.success) {
    return actionError(
      'Please correct the highlighted fields.',
      fieldErrorsFrom(parsed.error),
    )
  }

  const d = parsed.data
  const lock = periodLockError(business, d.date)
  if (lock) return actionError(lock)

  const party = await prisma.party.findFirst({
    where: { id: d.partyId, businessId: business.id },
  })
  if (!party) return actionError('That supplier no longer exists.')

  const splits: PaymentSplit[] = read.splits ?? [{ mode: d.mode, amount: d.amount, reference: d.reference, accountId: (formData.get('accountId') as string | null) || undefined }]
  const touched = new Set<string>()
  await prisma.$transaction(async (tx) => {
    // Lock the party's open documents so two simultaneous payments can't allocate the same due
    await tx.$queryRaw`SELECT id FROM "Purchase" WHERE "partyId" = ${d.partyId} AND "businessId" = ${business.id} AND "status"::text NOT IN ('PAID', 'CANCELLED') FOR UPDATE`
    for (const s of splits) {
      for (const id of await allocateSupplierPaymentTx(tx, business.id, d.partyId, d.date, s)) touched.add(id)
    }
  })
  const n = touched.size

  await audit({
    businessId: business.id,
    userId,
    action: 'payment.out',
    entity: 'Party',
    entityId: d.partyId,
    summary: `Paid supplier ₹${money(d.amount).toFixed(2)} (${read.splits ? describeSplits(splits) : d.mode}), allocated to ${n} bill${n === 1 ? '' : 's'}`,
  })

  return { status: 'success', message: `Payment recorded against ${n} bill${n === 1 ? '' : 's'}.` }
}

export async function updatePurchaseAction(
  purchaseId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business, userId, role } = await requireBusiness()

  const raw = Object.fromEntries(formData)
  const parsed = purchaseSchema.safeParse(raw)
  if (!parsed.success) {
    return actionError('Please correct the highlighted fields.', fieldErrorsFrom(parsed.error))
  }

  const d = { ...parsed.data, lines: await withUnitFactors(business.id, parsed.data.lines) }

  const existing = await prisma.purchase.findFirst({
    where: { id: purchaseId, businessId: business.id },
    include: { lines: true, _count: { select: { allocations: true } } },
  })
  if (!existing) return actionError('Purchase not found.')
  const blocked = staffEditError(role, existing.date) ?? periodLockError(business, existing.date, d.date)
  if (blocked) return actionError(blocked)
  if (existing.status === 'CANCELLED') return actionError('A cancelled purchase cannot be edited.')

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

  if (existing._count.allocations > 0) {
    if (d.partyId !== existing.partyId) {
      return actionError('The supplier cannot be changed once a payment is recorded.')
    }
    if (totals.total.lessThan(money(existing.amountPaid))) {
      return actionError(
        `The total cannot be less than the ₹${money(existing.amountPaid).toFixed(2)} already paid.`,
      )
    }
  }

  await prisma.$transaction(async (tx) => {
    // Reverse stock for old lines
    await reverseStock(tx, {
      businessId: business.id,
      refId: purchaseId,
      refTypes: STOCK_FAMILIES.purchase,
      reversalRefType: 'PURCHASE_EDITED',
      date: todayIST(),
    })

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
          unitFactor: line.unitFactor,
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
        await receiveStock(tx, {
          businessId: business.id,
          itemId: line.itemId,
          qty: baseQty(line),
          rate: new Decimal(line.rate).div(line.unitFactor),
          value: totals.lines[i].taxableValue,
          date: d.date,
          refType: 'PURCHASE',
          refId: purchaseId,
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
        reverseCharge: d.reverseCharge,
      },
    })

    await recalcPurchase(tx, purchaseId)
    await postSource(tx, business.id, 'PURCHASE', purchaseId)
    if (existing.purchaseOrderId) await recalcPurchaseOrder(tx, existing.purchaseOrderId)
  })

  await audit({
    businessId: business.id,
    userId,
    action: 'purchase.update',
    entity: 'Purchase',
    entityId: purchaseId,
    summary: `Edited purchase bill ${existing.billNo}`,
  })

  revalidatePath('/purchases')
  revalidatePath('/items')
  revalidatePath(`/purchases/${purchaseId}`)
  redirect(`/purchases/${purchaseId}`)
}

export async function deletePurchaseAction(formData: FormData) {
  const { business, userId } = await requireOwnerBusiness()
  const purchaseId = formData.get('purchaseId') as string

  const purchase = await prisma.purchase.findFirst({
    where: { id: purchaseId, businessId: business.id },
    include: { lines: true, debitAllocations: true },
  })
  if (!purchase) redirect('/purchases')
  if (purchase.status === 'CANCELLED') redirect(`/purchases/${purchaseId}`)
  if (periodLockError(business, purchase.date)) redirect(`/purchases/${purchaseId}?error=period-locked`)

  await prisma.$transaction(async (tx) => {
    const affectedDebitNoteIds = purchase.debitAllocations.map((a) => a.debitNoteId)

    // Cancelling removes the received stock, so refuse if the goods have already been sold on
    for (const line of purchase.lines) {
      if (!line.itemId) continue
      const item = await tx.item.findFirst({ where: { id: line.itemId, businessId: business.id } })
      if (item && new Decimal(item.stockQty.toString()).minus(baseQty(line)).isNegative()) {
        throw new Error(`Cannot cancel: stock for ${item.name} would go negative`)
      }
    }

    // Reverse stock
    await reverseStock(tx, {
      businessId: business.id,
      refId: purchaseId,
      refTypes: STOCK_FAMILIES.purchase,
      reversalRefType: 'PURCHASE_CANCELLED',
      date: todayIST(),
    })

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
    await postSource(tx, business.id, 'PURCHASE', purchaseId)
    if (purchase.purchaseOrderId) await recalcPurchaseOrder(tx, purchase.purchaseOrderId)
  })

  await audit({
    businessId: business.id,
    userId,
    action: 'purchase.cancel',
    entity: 'Purchase',
    entityId: purchaseId,
    summary: `Cancelled purchase bill ${purchase.billNo}`,
  })

  revalidatePath('/purchases')
  revalidatePath('/items')
  revalidatePath('/dashboard')
  redirect('/purchases?success=purchase-cancelled')
}
