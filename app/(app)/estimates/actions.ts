'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { createInvoiceCore } from '@/lib/create-invoice'
import { todayIST } from '@/lib/dates'
import type { InvoiceLineInput } from '@/lib/schemas/invoice'
import { checkOwnership } from '@/lib/guards'
import { estimateSchema } from '@/lib/schemas/estimate'
import { type ActionState, actionError, fieldErrorsFrom } from '@/lib/action-result'
import { computeInvoice, isInterState } from '@/lib/gst'

export async function createEstimateAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business } = await requireBusiness()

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

  revalidatePath('/estimates')
  redirect(`/estimates/${estimateId}`)
}

export async function updateEstimateAction(
  estimateId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business } = await requireBusiness()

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

  revalidatePath('/estimates')
  revalidatePath(`/estimates/${estimateId}`)
  redirect(`/estimates/${estimateId}`)
}

export async function convertEstimateToInvoiceAction(formData: FormData) {
  const { business } = await requireBusiness()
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
    )
    invoiceId = result.invoiceId
  } catch (err) {
    // Release the claim so the estimate can be converted again once the problem is fixed
    await prisma.estimate.updateMany({
      where: { id: estimateId, businessId: business.id },
      data: { status: estimate.status },
    })
    throw err
  }

  revalidatePath('/estimates')
  revalidatePath('/invoices')
  revalidatePath('/items')
  redirect(`/invoices/${invoiceId}?success=invoice-created`)
}

export async function deleteEstimateAction(formData: FormData) {
  const { business } = await requireBusiness()
  const estimateId = formData.get('estimateId') as string

  const estimate = await prisma.estimate.findFirst({
    where: { id: estimateId, businessId: business.id },
  })
  if (!estimate) redirect('/estimates')

  await prisma.estimate.delete({ where: { id: estimateId } })

  revalidatePath('/estimates')
  redirect('/estimates')
}
