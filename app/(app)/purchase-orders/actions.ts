'use server'

import { withUnitFactors } from '@/lib/item-units'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireBusiness } from '@/lib/tenant'
import { requireOwnerBusiness, staffEditError } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { audit } from '@/lib/audit'
import { checkOwnership } from '@/lib/guards'
import { nextDocumentNumber } from '@/lib/numbering'
import { recalcPurchaseOrder } from '@/lib/orders'
import { purchaseOrderSchema } from '@/lib/schemas/order'
import { computeInvoice, isInterState } from '@/lib/gst'
import { type ActionState, actionError, fieldErrorsFrom } from '@/lib/action-result'

type Totals = ReturnType<typeof computeInvoice>

const lineData = (lines: { itemId?: string; description: string; hsnCode?: string; qty: number; unit: string; unitFactor: string; rate: number; gstRatePct: number }[], totals: Totals) =>
  lines.map((line, i) => ({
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
  }))

const headerData = (totals: Totals) => ({
  subTotal: totals.subTotal.toString(),
  cgstAmt: totals.cgstAmt.toString(),
  sgstAmt: totals.sgstAmt.toString(),
  igstAmt: totals.igstAmt.toString(),
  roundOff: totals.roundOff.toString(),
  total: totals.total.toString(),
})

/** A promise to buy: it moves no stock and posts nothing until the supplier's bill is recorded against it. */
export async function createPurchaseOrderAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { business, userId } = await requireBusiness()

  const raw = Object.fromEntries(formData)
  const parsed = purchaseOrderSchema.safeParse(raw)
  if (!parsed.success) return actionError('Please correct the highlighted fields.', fieldErrorsFrom(parsed.error))
  const d = parsed.data

  const ownership = await checkOwnership(business.id, { partyId: d.partyId, itemIds: d.lines.map((l) => l.itemId) }, 'supplier')
  if (ownership) return actionError(ownership, ownership.includes('supplier') ? { partyId: 'Choose a supplier' } : undefined)

  const lines = await withUnitFactors(business.id, d.lines)
  const supplier = await prisma.party.findFirst({ where: { id: d.partyId, businessId: business.id }, select: { stateCode: true } })
  const interState = isInterState(business.stateCode, supplier?.stateCode ?? business.stateCode)
  const totals = computeInvoice(lines, interState)

  const id = await prisma.$transaction(async (tx) => {
    const number = await nextDocumentNumber(tx, { businessId: business.id, series: 'PURCHASE_ORDER', prefix: 'PO-', date: d.date })
    const order = await tx.purchaseOrder.create({
      data: {
        businessId: business.id,
        partyId: d.partyId,
        number,
        date: d.date,
        expectedDate: d.expectedDate ?? null,
        isInterState: interState,
        notes: d.notes ?? null,
        ...headerData(totals),
        lines: { create: lineData(lines, totals) },
      },
    })
    return order.id
  })

  await audit({ businessId: business.id, userId, action: 'purchaseorder.create', entity: 'PurchaseOrder', entityId: id, summary: `Created a purchase order (₹${totals.total.toFixed(2)})` })
  revalidatePath('/purchase-orders')
  redirect(`/purchase-orders/${id}`)
}

export async function updatePurchaseOrderAction(orderId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const { business, userId, role } = await requireBusiness()

  const raw = Object.fromEntries(formData)
  const parsed = purchaseOrderSchema.safeParse(raw)
  if (!parsed.success) return actionError('Please correct the highlighted fields.', fieldErrorsFrom(parsed.error))
  const d = parsed.data

  const existing = await prisma.purchaseOrder.findFirst({ where: { id: orderId, businessId: business.id } })
  if (!existing) return actionError('Purchase order not found.')
  if (existing.status === 'CLOSED' || existing.status === 'CANCELLED') return actionError('A completed or cancelled order cannot be edited.')
  { const blocked = staffEditError(role, existing.date); if (blocked) return actionError(blocked) }

  const ownership = await checkOwnership(business.id, { partyId: d.partyId, itemIds: d.lines.map((l) => l.itemId) }, 'supplier')
  if (ownership) return actionError(ownership)

  const lines = await withUnitFactors(business.id, d.lines)
  const supplier = await prisma.party.findFirst({ where: { id: d.partyId, businessId: business.id }, select: { stateCode: true } })
  const interState = isInterState(business.stateCode, supplier?.stateCode ?? business.stateCode)
  const totals = computeInvoice(lines, interState)

  await prisma.$transaction(async (tx) => {
    await tx.purchaseOrderLine.deleteMany({ where: { orderId } })
    await tx.purchaseOrder.update({
      where: { id: orderId },
      data: {
        partyId: d.partyId,
        date: d.date,
        expectedDate: d.expectedDate ?? null,
        isInterState: interState,
        notes: d.notes ?? null,
        ...headerData(totals),
        lines: { create: lineData(lines, totals) },
      },
    })
    await recalcPurchaseOrder(tx, orderId) // the new lines may already be partly billed
  })

  await audit({ businessId: business.id, userId, action: 'purchaseorder.update', entity: 'PurchaseOrder', entityId: orderId, summary: `Edited purchase order ${existing.number}` })
  revalidatePath('/purchase-orders')
  revalidatePath(`/purchase-orders/${orderId}`)
  redirect(`/purchase-orders/${orderId}`)
}

/** Stop an order. What was already received stays received; the rest is no longer expected. */
export async function cancelPurchaseOrderAction(formData: FormData) {
  const { business, userId } = await requireOwnerBusiness()
  const orderId = String(formData.get('orderId'))
  const order = await prisma.purchaseOrder.findFirst({ where: { id: orderId, businessId: business.id } })
  if (!order) redirect('/purchase-orders')
  if (order.status === 'CLOSED') redirect(`/purchase-orders/${orderId}?error=completed`)

  await prisma.purchaseOrder.update({ where: { id: orderId }, data: { status: 'CANCELLED' } })
  await audit({ businessId: business.id, userId, action: 'purchaseorder.cancel', entity: 'PurchaseOrder', entityId: orderId, summary: `Cancelled purchase order ${order.number}` })
  revalidatePath('/purchase-orders')
  redirect(`/purchase-orders/${orderId}?success=order-cancelled`)
}

export async function reopenPurchaseOrderAction(formData: FormData) {
  const { business, userId } = await requireOwnerBusiness()
  const orderId = String(formData.get('orderId'))
  const order = await prisma.purchaseOrder.findFirst({ where: { id: orderId, businessId: business.id } })
  if (!order || order.status !== 'CANCELLED') redirect('/purchase-orders')

  await prisma.$transaction(async (tx) => {
    await tx.purchaseOrder.update({ where: { id: orderId }, data: { status: 'OPEN' } })
    await recalcPurchaseOrder(tx, orderId)
  })
  await audit({ businessId: business.id, userId, action: 'purchaseorder.reopen', entity: 'PurchaseOrder', entityId: orderId, summary: `Reopened purchase order ${order.number}` })
  revalidatePath('/purchase-orders')
  redirect(`/purchase-orders/${orderId}?success=order-reopened`)
}

export async function deletePurchaseOrderAction(formData: FormData) {
  const { business, userId } = await requireOwnerBusiness()
  const orderId = String(formData.get('orderId'))
  const order = await prisma.purchaseOrder.findFirst({ where: { id: orderId, businessId: business.id } })
  if (!order) redirect('/purchase-orders')
  // An order that has been billed is part of the record: cancel it instead
  if ((await prisma.purchase.count({ where: { purchaseOrderId: orderId } })) > 0) redirect(`/purchase-orders/${orderId}?error=has-invoices`)

  await prisma.purchaseOrder.delete({ where: { id: orderId } })
  await audit({ businessId: business.id, userId, action: 'purchaseorder.delete', entity: 'PurchaseOrder', entityId: orderId, summary: `Deleted purchase order ${order.number}` })
  revalidatePath('/purchase-orders')
  redirect('/purchase-orders?success=order-deleted')
}
