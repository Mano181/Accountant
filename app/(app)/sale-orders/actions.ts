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
import { recalcSaleOrder } from '@/lib/orders'
import { saleOrderSchema } from '@/lib/schemas/order'
import { computeInvoice, isInterState } from '@/lib/gst'
import { type ActionState, actionError, fieldErrorsFrom } from '@/lib/action-result'

type Totals = ReturnType<typeof computeInvoice>

const lineData = (lines: { itemId?: string; description: string; hsnCode?: string; qty: number; unit: string; unitFactor: string; rate: number; discountPct?: number; gstRatePct: number }[], totals: Totals) =>
  lines.map((line, i) => ({
    itemId: line.itemId ?? null,
    description: line.description,
    hsnCode: line.hsnCode ?? null,
    qty: String(line.qty),
    unit: line.unit,
    unitFactor: line.unitFactor,
    rate: String(line.rate),
    discountPct: String(line.discountPct ?? 0),
    gstRatePct: String(line.gstRatePct),
    taxableValue: totals.lines[i].taxableValue.toString(),
    cgstAmt: totals.lines[i].cgstAmt.toString(),
    sgstAmt: totals.lines[i].sgstAmt.toString(),
    igstAmt: totals.lines[i].igstAmt.toString(),
    lineTotal: totals.lines[i].lineTotal.toString(),
  }))

const headerData = (totals: Totals) => ({
  subTotal: totals.subTotal.toString(),
  discountAmt: totals.discountAmt.toString(),
  cgstAmt: totals.cgstAmt.toString(),
  sgstAmt: totals.sgstAmt.toString(),
  igstAmt: totals.igstAmt.toString(),
  roundOff: totals.roundOff.toString(),
  total: totals.total.toString(),
})

/** A promise to sell: it moves no stock and posts nothing until an invoice is raised against it. */
export async function createSaleOrderAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { business, userId } = await requireBusiness()

  const raw = Object.fromEntries(formData)
  const parsed = saleOrderSchema.safeParse(raw)
  if (!parsed.success) return actionError('Please correct the highlighted fields.', fieldErrorsFrom(parsed.error))
  const d = parsed.data

  const ownership = await checkOwnership(business.id, { partyId: d.partyId, itemIds: d.lines.map((l) => l.itemId) }, 'customer')
  if (ownership) return actionError(ownership, ownership.includes('customer') ? { partyId: 'Choose a customer' } : undefined)

  const lines = await withUnitFactors(business.id, d.isGst ? d.lines : d.lines.map((l) => ({ ...l, gstRatePct: 0 })))
  const interState = isInterState(business.stateCode, String(raw.placeOfSupplyState ?? business.stateCode))
  const totals = computeInvoice(lines, interState)

  const id = await prisma.$transaction(async (tx) => {
    const number = await nextDocumentNumber(tx, { businessId: business.id, series: 'SALE_ORDER', prefix: 'SO-', date: d.date })
    const order = await tx.saleOrder.create({
      data: {
        businessId: business.id,
        partyId: d.partyId,
        number,
        date: d.date,
        expectedDate: d.expectedDate ?? null,
        isGst: d.isGst,
        isInterState: interState,
        notes: d.notes ?? null,
        ...headerData(totals),
        lines: { create: lineData(lines, totals) },
      },
    })
    return order.id
  })

  await audit({ businessId: business.id, userId, action: 'saleorder.create', entity: 'SaleOrder', entityId: id, summary: `Created a sale order (₹${totals.total.toFixed(2)})` })
  revalidatePath('/sale-orders')
  redirect(`/sale-orders/${id}`)
}

export async function updateSaleOrderAction(orderId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const { business, userId, role } = await requireBusiness()

  const raw = Object.fromEntries(formData)
  const parsed = saleOrderSchema.safeParse(raw)
  if (!parsed.success) return actionError('Please correct the highlighted fields.', fieldErrorsFrom(parsed.error))
  const d = parsed.data

  const existing = await prisma.saleOrder.findFirst({ where: { id: orderId, businessId: business.id } })
  if (!existing) return actionError('Sale order not found.')
  if (existing.status === 'CLOSED' || existing.status === 'CANCELLED') return actionError('A completed or cancelled order cannot be edited.')
  { const blocked = staffEditError(role, existing.date); if (blocked) return actionError(blocked) }

  const ownership = await checkOwnership(business.id, { partyId: d.partyId, itemIds: d.lines.map((l) => l.itemId) }, 'customer')
  if (ownership) return actionError(ownership)

  const lines = await withUnitFactors(business.id, d.isGst ? d.lines : d.lines.map((l) => ({ ...l, gstRatePct: 0 })))
  const interState = isInterState(business.stateCode, String(raw.placeOfSupplyState ?? business.stateCode))
  const totals = computeInvoice(lines, interState)

  await prisma.$transaction(async (tx) => {
    await tx.saleOrderLine.deleteMany({ where: { orderId } })
    await tx.saleOrder.update({
      where: { id: orderId },
      data: {
        partyId: d.partyId,
        date: d.date,
        expectedDate: d.expectedDate ?? null,
        isGst: d.isGst,
        isInterState: interState,
        notes: d.notes ?? null,
        ...headerData(totals),
        lines: { create: lineData(lines, totals) },
      },
    })
    await recalcSaleOrder(tx, orderId) // the new lines may already be partly billed
  })

  await audit({ businessId: business.id, userId, action: 'saleorder.update', entity: 'SaleOrder', entityId: orderId, summary: `Edited sale order ${existing.number}` })
  revalidatePath('/sale-orders')
  revalidatePath(`/sale-orders/${orderId}`)
  redirect(`/sale-orders/${orderId}`)
}

/** Stop an order. What was already billed stays billed; the rest will not be supplied. */
export async function cancelSaleOrderAction(formData: FormData) {
  const { business, userId } = await requireOwnerBusiness()
  const orderId = String(formData.get('orderId'))
  const order = await prisma.saleOrder.findFirst({ where: { id: orderId, businessId: business.id } })
  if (!order) redirect('/sale-orders')
  if (order.status === 'CLOSED') redirect(`/sale-orders/${orderId}?error=completed`)

  await prisma.saleOrder.update({ where: { id: orderId }, data: { status: 'CANCELLED' } })
  await audit({ businessId: business.id, userId, action: 'saleorder.cancel', entity: 'SaleOrder', entityId: orderId, summary: `Cancelled sale order ${order.number}` })
  revalidatePath('/sale-orders')
  redirect(`/sale-orders/${orderId}?success=order-cancelled`)
}

export async function reopenSaleOrderAction(formData: FormData) {
  const { business, userId } = await requireOwnerBusiness()
  const orderId = String(formData.get('orderId'))
  const order = await prisma.saleOrder.findFirst({ where: { id: orderId, businessId: business.id } })
  if (!order || order.status !== 'CANCELLED') redirect('/sale-orders')

  await prisma.$transaction(async (tx) => {
    await tx.saleOrder.update({ where: { id: orderId }, data: { status: 'OPEN' } })
    await recalcSaleOrder(tx, orderId)
  })
  await audit({ businessId: business.id, userId, action: 'saleorder.reopen', entity: 'SaleOrder', entityId: orderId, summary: `Reopened sale order ${order.number}` })
  revalidatePath('/sale-orders')
  redirect(`/sale-orders/${orderId}?success=order-reopened`)
}

export async function deleteSaleOrderAction(formData: FormData) {
  const { business, userId } = await requireOwnerBusiness()
  const orderId = String(formData.get('orderId'))
  const order = await prisma.saleOrder.findFirst({ where: { id: orderId, businessId: business.id } })
  if (!order) redirect('/sale-orders')
  // An order that has been billed is part of the record: cancel it instead
  if ((await prisma.invoice.count({ where: { saleOrderId: orderId } })) > 0) redirect(`/sale-orders/${orderId}?error=has-invoices`)

  await prisma.saleOrder.delete({ where: { id: orderId } })
  await audit({ businessId: business.id, userId, action: 'saleorder.delete', entity: 'SaleOrder', entityId: orderId, summary: `Deleted sale order ${order.number}` })
  revalidatePath('/sale-orders')
  redirect('/sale-orders?success=order-deleted')
}
