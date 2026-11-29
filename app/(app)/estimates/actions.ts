'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { requireOwnerBusiness } from '@/lib/roles'
import { createInvoiceCore, PeriodLockedError } from '@/lib/create-invoice'
import { audit } from '@/lib/audit'
import { staffEditError } from '@/lib/roles'
import { todayIST } from '@/lib/dates'
import type { InvoiceLineInput } from '@/lib/schemas/invoice'
import { checkOwnership } from '@/lib/guards'
import { estimateSchema } from '@/lib/schemas/estimate'
import { type ActionState, actionError, fieldErrorsFrom } from '@/lib/action-result'
import { computeInvoice, isInterState } from '@/lib/gst'
import { nextDocumentNumber } from '@/lib/numbering'

export async function createEstimateAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business, userId } = await requireBusiness()

  const raw = Object.fromEntries(formData)
  const parsed = estimateSchema.safeParse(raw)
  if (!parsed.success) {
    return actionError('Please correct the highlighted fields.', fieldErrorsFrom(parsed.error))
  }

  const d = parsed.data

  const party = await prisma.party.findFirst({
    where: { id: d.partyId, businessId: business.id },
  })
  if (!party) return actionError('Select a valid customer.', { partyId: 'Choose a customer' })
  const ownership = await checkOwnership(business.id, { itemIds: d.lines.map((l) => l.itemId) })
  if (ownership) return actionError(ownership)

  const lines = d.isGst ? d.lines : d.lines.map((l) => ({ ...l, gstRatePct: 0 }))
  const interState = isInterState(business.stateCode, raw.placeOfSupplyState as string)
  const totals = computeInvoice(lines, interState)

  let estimateId = ''

  await prisma.$transaction(async (tx) => {
    const biz = await tx.business.update({
      where: { id: business.id },
      data: { nextEstimateNo: { increment: 1 } },
      select: { nextEstimateNo: true, estimatePrefix: true },
    })
    const number = `${biz.estimatePrefix}${biz.nextEstimateNo - 1}`

    const estimate = await tx.estimate.create({
      data: {
        businessId: business.id,
        partyId: d.partyId,
        number: number,
        date: d.date,
        validUntil: d.validUntil ?? null,
        isGst: d.isGst,
        isInterState: interState,
        notes: d.notes ?? null,
        subTotal: totals.subTotal.toString(),
        discountAmt: totals.discountAmt.toString(),
        cgstAmt: totals.cgstAmt.toString(),
        sgstAmt: totals.sgstAmt.toString(),
        igstAmt: totals.igstAmt.toString(),
        total: totals.total.toString(),
        lines: {
          create: lines.map((line, i) => ({
            itemId: line.itemId ?? null,
            description: line.description,
            hsnCode: line.hsnCode ?? null,
            qty: String(line.qty),
            unit: line.unit,
            rate: String(line.rate),
            discountPct: String(line.discountPct ?? 0),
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
    estimateId = estimate.id
  })

  await audit({
    businessId: business.id,
    userId,
    action: 'estimate.create',
    entity: 'Estimate',
    entityId: estimateId,
    summary: `Created an estimate`,
  })

  revalidatePath('/estimates')
  redirect(`/estimates/${estimateId}`)
}

export async function updateEstimateAction(
  estimateId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business, userId, role } = await requireBusiness()

  const raw = Object.fromEntries(formData)
  const parsed = estimateSchema.safeParse(raw)
  if (!parsed.success) {
    return actionError('Please correct the highlighted fields.', fieldErrorsFrom(parsed.error))
  }

  const d = parsed.data

  const existing = await prisma.estimate.findFirst({
    where: { id: estimateId, businessId: business.id },
  })
  if (!existing) return actionError('Estimate not found.')
  { const blocked = staffEditError(role, existing.date); if (blocked) return actionError(blocked) }

  const party = await prisma.party.findFirst({
    where: { id: d.partyId, businessId: business.id },
  })
  if (!party) return actionError('Select a valid customer.', { partyId: 'Choose a customer' })
  const ownership = await checkOwnership(business.id, { itemIds: d.lines.map((l) => l.itemId) })
  if (ownership) return actionError(ownership)

  const lines = d.isGst ? d.lines : d.lines.map((l) => ({ ...l, gstRatePct: 0 }))
  const interState = isInterState(business.stateCode, raw.placeOfSupplyState as string)
  const totals = computeInvoice(lines, interState)

  await prisma.$transaction(async (tx) => {
    await tx.estimateLine.deleteMany({ where: { estimateId } })

    await tx.estimate.update({
      where: { id: estimateId },
      data: {
        partyId: d.partyId,
        date: d.date,
        validUntil: d.validUntil ?? null,
        isGst: d.isGst,
        isInterState: interState,
        notes: d.notes ?? null,
        subTotal: totals.subTotal.toString(),
        discountAmt: totals.discountAmt.toString(),
        cgstAmt: totals.cgstAmt.toString(),
        sgstAmt: totals.sgstAmt.toString(),
        igstAmt: totals.igstAmt.toString(),
        total: totals.total.toString(),
        lines: {
          create: lines.map((line, i) => ({
            itemId: line.itemId ?? null,
            description: line.description,
            hsnCode: line.hsnCode ?? null,
            qty: String(line.qty),
            unit: line.unit,
            rate: String(line.rate),
            discountPct: String(line.discountPct ?? 0),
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
  })

  await audit({
    businessId: business.id,
    userId,
    action: 'estimate.update',
    entity: 'Estimate',
    entityId: estimateId,
    summary: `Edited estimate ${existing.number}`,
  })

  revalidatePath('/estimates')
  revalidatePath(`/estimates/${estimateId}`)
  redirect(`/estimates/${estimateId}`)
}

export async function convertEstimateToInvoiceAction(formData: FormData) {
  const { business, userId } = await requireBusiness()
  const estimateId = formData.get('estimateId') as string

  const estimate = await prisma.estimate.findFirst({
    where: { id: estimateId, businessId: business.id },
    include: {
      lines: { orderBy: { id: 'asc' } },
      party: { select: { stateCode: true } },
    },
  })
  if (!estimate) redirect('/estimates')
  if (estimate.status === 'ACCEPTED') redirect(`/estimates/${estimateId}?error=already-converted`)

  // Claim the estimate first, so a double click or a second tab can't convert it twice
  const claimed = await prisma.estimate.updateMany({
    where: { id: estimateId, businessId: business.id, status: { not: 'ACCEPTED' } },
    data: { status: 'ACCEPTED' },
  })
  if (claimed.count === 0) redirect(`/estimates/${estimateId}?error=already-converted`)

  let invoiceId = ''
  try {
    // Same path as a normal invoice: stock moves, numbering and tax are computed on the server
    const result = await createInvoiceCore(
      {
        partyId: estimate.partyId,
        date: todayIST(),
        placeOfSupplyState: estimate.party.stateCode ?? business.stateCode,
        isGst: estimate.isGst,
        notes: estimate.notes ?? undefined,
        clientId: undefined,
        saleOrderId: undefined,
        lines: estimate.lines.map((l) => ({
          itemId: l.itemId ?? undefined,
          description: l.description,
          hsnCode: l.hsnCode ?? undefined,
          qty: Number(l.qty),
          unit: l.unit as InvoiceLineInput['unit'],
          rate: Number(l.rate),
          discountPct: Number(l.discountPct),
          gstRatePct: Number(l.gstRatePct),
        })),
      },
      business,
      { userId },
    )
    invoiceId = result.invoiceId
  } catch (err) {
    // Release the claim so the estimate can be converted again once the problem is fixed
    await prisma.estimate.updateMany({
      where: { id: estimateId, businessId: business.id },
      data: { status: estimate.status },
    })
    if (err instanceof PeriodLockedError) redirect(`/estimates/${estimateId}?error=period-locked`)
    throw err
  }

  await audit({
    businessId: business.id,
    userId,
    action: 'estimate.convert',
    entity: 'Estimate',
    entityId: estimateId,
    summary: `Converted estimate ${estimate.number} to an invoice`,
  })

  revalidatePath('/estimates')
  revalidatePath('/invoices')
  revalidatePath('/items')
  redirect(`/invoices/${invoiceId}?success=invoice-created`)
}

/** The customer accepted the estimate and wants it delivered later: it becomes a sale order. */
export async function convertEstimateToSaleOrderAction(formData: FormData) {
  const { business, userId } = await requireBusiness()
  const estimateId = formData.get('estimateId') as string

  const estimate = await prisma.estimate.findFirst({
    where: { id: estimateId, businessId: business.id },
    include: { lines: { orderBy: { id: 'asc' } } },
  })
  if (!estimate) redirect('/estimates')
  if (estimate.status === 'ACCEPTED') redirect(`/estimates/${estimateId}?error=already-converted`)

  // Claim the estimate first, so a double click or a second tab can't convert it twice
  const claimed = await prisma.estimate.updateMany({
    where: { id: estimateId, businessId: business.id, status: { not: 'ACCEPTED' } },
    data: { status: 'ACCEPTED' },
  })
  if (claimed.count === 0) redirect(`/estimates/${estimateId}?error=already-converted`)

  let orderId = ''
  try {
    const today = todayIST()
    orderId = await prisma.$transaction(async (tx) => {
      const number = await nextDocumentNumber(tx, { businessId: business.id, series: 'SALE_ORDER', prefix: 'SO-', date: today })
      const order = await tx.saleOrder.create({
        data: {
          businessId: business.id,
          partyId: estimate.partyId,
          number,
          date: today,
          isGst: estimate.isGst,
          isInterState: estimate.isInterState,
          notes: estimate.notes,
          subTotal: estimate.subTotal.toString(),
          discountAmt: estimate.discountAmt.toString(),
          cgstAmt: estimate.cgstAmt.toString(),
          sgstAmt: estimate.sgstAmt.toString(),
          igstAmt: estimate.igstAmt.toString(),
          roundOff: estimate.roundOff.toString(),
          total: estimate.total.toString(),
          lines: {
            create: estimate.lines.map((l) => ({
              itemId: l.itemId,
              description: l.description,
              hsnCode: l.hsnCode,
              qty: l.qty.toString(),
              unit: l.unit,
              rate: l.rate.toString(),
              discountPct: l.discountPct.toString(),
              gstRatePct: l.gstRatePct.toString(),
              taxableValue: l.taxableValue.toString(),
              cgstAmt: l.cgstAmt.toString(),
              sgstAmt: l.sgstAmt.toString(),
              igstAmt: l.igstAmt.toString(),
              lineTotal: l.lineTotal.toString(),
            })),
          },
        },
      })
      return order.id
    })
  } catch (err) {
    await prisma.estimate.updateMany({ where: { id: estimateId, businessId: business.id }, data: { status: estimate.status } })
    throw err
  }

  await audit({ businessId: business.id, userId, action: 'estimate.convert', entity: 'Estimate', entityId: estimateId, summary: `Converted estimate ${estimate.number} to a sale order` })
  revalidatePath('/estimates')
  revalidatePath('/sale-orders')
  redirect(`/sale-orders/${orderId}?success=order-created`)
}

export async function deleteEstimateAction(formData: FormData) {
  const { business, userId } = await requireOwnerBusiness()
  const estimateId = formData.get('estimateId') as string

  const estimate = await prisma.estimate.findFirst({
    where: { id: estimateId, businessId: business.id },
  })
  if (!estimate) redirect('/estimates')

  await prisma.estimate.delete({ where: { id: estimateId } })

  await audit({
    businessId: business.id,
    userId,
    action: 'estimate.delete',
    entity: 'Estimate',
    entityId: estimateId,
    summary: `Deleted estimate ${estimate.number}`,
  })

  revalidatePath('/estimates')
  redirect('/estimates')
}
