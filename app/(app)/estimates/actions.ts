'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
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

  const partyStateCode = estimate.party.stateCode ?? business.stateCode
  const interState = isInterState(business.stateCode, partyStateCode)

  let invoiceId = ''

  await prisma.$transaction(async (tx) => {
    const biz = await tx.business.update({
      where: { id: business.id },
      data: estimate.isGst
        ? { nextInvoiceNo: { increment: 1 } }
        : { nextNonGstNo: { increment: 1 } },
      select: { nextInvoiceNo: true, nextNonGstNo: true, invoicePrefix: true, nonGstPrefix: true },
    })

    const counter = estimate.isGst ? biz.nextInvoiceNo - 1 : biz.nextNonGstNo - 1
    const prefix = estimate.isGst ? biz.invoicePrefix : biz.nonGstPrefix
    const number = `${prefix}${counter}`

    const invoice = await tx.invoice.create({
      data: {
        businessId: business.id,
        partyId: estimate.partyId,
        number,
        isGst: estimate.isGst,
        date: new Date(),
        placeOfSupplyState: partyStateCode,
        isInterState: interState,
        subTotal: estimate.subTotal.toString(),
        discountAmt: estimate.discountAmt.toString(),
        cgstAmt: estimate.cgstAmt.toString(),
        sgstAmt: estimate.sgstAmt.toString(),
        igstAmt: estimate.igstAmt.toString(),
        roundOff: estimate.roundOff.toString(),
        total: estimate.total.toString(),
        amountPaid: '0',
        status: 'UNPAID',
        notes: estimate.notes ?? null,
        lines: {
          create: estimate.lines.map((l) => ({
            itemId: l.itemId ?? null,
            description: l.description,
            hsnCode: l.hsnCode ?? null,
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
    invoiceId = invoice.id

    await tx.estimate.update({
      where: { id: estimateId },
      data: { status: 'ACCEPTED' },
    })
  })

  revalidatePath('/estimates')
  revalidatePath('/invoices')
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
