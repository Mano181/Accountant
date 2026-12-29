'use server'

import { withUnitFactors } from '@/lib/item-units'
import { baseQty } from '@/lib/units'
import { postSource, removeSource } from '@/lib/ledger'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import Decimal from 'decimal.js'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { periodLockError } from '@/lib/period'
import { audit } from '@/lib/audit'
import { requireOwnerBusiness, staffEditError } from '@/lib/roles'
import { checkOwnership } from '@/lib/guards'
import { nextDocumentNumber } from '@/lib/numbering'
import { moveStock, reverseStock, STOCK_FAMILIES } from '@/lib/stock'
import { todayIST } from '@/lib/dates'
import { creditNoteSchema } from '@/lib/schemas/credit-note'
import { type ActionState, actionError, fieldErrorsFrom } from '@/lib/action-result'
import { computeInvoice, isInterState, money } from '@/lib/gst'
import { recalcCreditNote, recalcInvoice } from '@/lib/recalc'

export async function createCreditNoteAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business, userId } = await requireBusiness()

  const raw = Object.fromEntries(formData)
  const parsed = creditNoteSchema.safeParse(raw)
  if (!parsed.success) {
    return actionError('Please correct the highlighted fields.', fieldErrorsFrom(parsed.error))
  }

  const d = parsed.data
  const lock = periodLockError(business, d.date)
  if (lock) return actionError(lock)

  const party = await prisma.party.findFirst({
    where: { id: d.partyId, businessId: business.id },
  })
  if (!party) return actionError('Select a valid customer.', { partyId: 'Choose a customer' })
  const ownership = await checkOwnership(business.id, { itemIds: d.lines.map((l) => l.itemId) })
  if (ownership) return actionError(ownership)

  const lines = await withUnitFactors(business.id, d.isGst ? d.lines : d.lines.map((l) => ({ ...l, gstRatePct: 0 })))
  const interState = isInterState(business.stateCode, d.placeOfSupplyState)
  const totals = computeInvoice(lines.map((l) => ({ ...l, discountPct: 0 })), interState)

  let creditNoteId = ''

  await prisma.$transaction(async (tx) => {
    const prefix = await tx.business.findUniqueOrThrow({
      where: { id: business.id },
      select: { creditNotePrefix: true },
    })
    const number = await nextDocumentNumber(tx, {
      businessId: business.id,
      series: 'CREDIT_NOTE',
      prefix: prefix.creditNotePrefix,
      date: d.date,
    })

    const creditNote = await tx.creditNote.create({
      data: {
        businessId: business.id,
        partyId: d.partyId,
        number: number,
        date: d.date,
        reason: d.reason ?? null,
        isGst: d.isGst,
        isInterState: interState,
        subTotal: totals.subTotal.toString(),
        cgstAmt: totals.cgstAmt.toString(),
        sgstAmt: totals.sgstAmt.toString(),
        igstAmt: totals.igstAmt.toString(),
        total: totals.total.toString(),
        amountApplied: '0',
        status: 'ISSUED',
        lines: {
          create: lines.map((line, i) => ({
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
    creditNoteId = creditNote.id

    // Stock reversal — items returned by customer increase stock
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      if (!line.itemId) continue
      await moveStock(tx, {
        businessId: business.id,
        itemId: line.itemId,
        date: d.date,
        qtyDelta: baseQty(line),
        reason: 'SALES_RETURN',
        refType: 'CREDIT_NOTE',
        refId: creditNote.id,
      })
    }
    await postSource(tx, business.id, 'CREDIT_NOTE', creditNote.id)
  })

  await audit({
    businessId: business.id,
    userId,
    action: 'creditnote.create',
    entity: 'CreditNote',
    entityId: creditNoteId,
    summary: `Created a credit note`,
  })

  revalidatePath('/credit-notes')
  revalidatePath('/items')
  redirect(`/credit-notes/${creditNoteId}`)
}

export async function updateCreditNoteAction(
  creditNoteId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business, userId, role } = await requireBusiness()

  const raw = Object.fromEntries(formData)
  const parsed = creditNoteSchema.safeParse(raw)
  if (!parsed.success) {
    return actionError('Please correct the highlighted fields.', fieldErrorsFrom(parsed.error))
  }

  const d = parsed.data

  const existing = await prisma.creditNote.findFirst({
    where: { id: creditNoteId, businessId: business.id },
    include: { lines: true },
  })
  if (!existing) return actionError('Credit note not found.')
  const blocked = staffEditError(role, existing.date) ?? periodLockError(business, existing.date, d.date)
  if (blocked) return actionError(blocked)

  const party = await prisma.party.findFirst({
    where: { id: d.partyId, businessId: business.id },
  })
  if (!party) return actionError('Select a valid customer.', { partyId: 'Choose a customer' })
  const ownership = await checkOwnership(business.id, { itemIds: d.lines.map((l) => l.itemId) })
  if (ownership) return actionError(ownership)

  const lines = await withUnitFactors(business.id, d.isGst ? d.lines : d.lines.map((l) => ({ ...l, gstRatePct: 0 })))
  const interState = isInterState(business.stateCode, d.placeOfSupplyState)
  const totals = computeInvoice(lines.map((l) => ({ ...l, discountPct: 0 })), interState)

  await prisma.$transaction(async (tx) => {
    // Reverse old stock entries
    await reverseStock(tx, {
      businessId: business.id,
      refId: creditNoteId,
      refTypes: STOCK_FAMILIES.creditNote,
      reversalRefType: 'CREDIT_NOTE_EDITED',
      date: todayIST(),
    })

    // Delete old lines
    await tx.creditNoteLine.deleteMany({ where: { creditNoteId } })

    // Create new lines
    await tx.creditNoteLine.createMany({
      data: lines.map((line, i) => ({
        creditNoteId,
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
    })

    // Create new stock entries
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      if (!line.itemId) continue
      await moveStock(tx, {
        businessId: business.id,
        itemId: line.itemId,
        date: d.date,
        qtyDelta: baseQty(line),
        reason: 'SALES_RETURN',
        refType: 'CREDIT_NOTE',
        refId: creditNoteId,
      })
    }

    // Update credit note header (keep number unchanged)
    await tx.creditNote.update({
      where: { id: creditNoteId },
      data: {
        partyId: d.partyId,
        date: d.date,
        reason: d.reason ?? null,
        isGst: d.isGst,
        isInterState: interState,
        subTotal: totals.subTotal.toString(),
        cgstAmt: totals.cgstAmt.toString(),
        sgstAmt: totals.sgstAmt.toString(),
        igstAmt: totals.igstAmt.toString(),
        total: totals.total.toString(),
      },
    })

    await recalcCreditNote(tx, creditNoteId)
    // Recalc all invoices already allocated against this credit note
    const affectedAllocs = await tx.creditNoteAllocation.findMany({
      where: { creditNoteId },
      select: { invoiceId: true },
    })
    for (const alloc of affectedAllocs) {
      await recalcInvoice(tx, alloc.invoiceId)
    }
    await postSource(tx, business.id, 'CREDIT_NOTE', creditNoteId)
  })

  await audit({
    businessId: business.id,
    userId,
    action: 'creditnote.update',
    entity: 'CreditNote',
    entityId: creditNoteId,
    summary: `Edited credit note ${existing.number}`,
  })

  revalidatePath('/credit-notes')
  revalidatePath(`/credit-notes/${creditNoteId}`)
  revalidatePath('/items')
  redirect(`/credit-notes/${creditNoteId}`)
}

/** Apply credit note to invoices. Form has `alloc_<invoiceId>` = amount fields. */
class ApplyError extends Error {}

export async function applyCreditNoteAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business, userId } = await requireBusiness()
  const creditNoteId = String(formData.get('creditNoteId'))

  const cn = await prisma.creditNote.findFirst({
    where: { id: creditNoteId, businessId: business.id },
  })
  if (!cn) return actionError('Credit note not found.')

  const unapplied = money(cn.total).minus(money(cn.amountApplied))
  if (unapplied.lessThanOrEqualTo(0)) return actionError('This credit note is fully applied.')

  // Parse allocations
  const allocations: { invoiceId: string; amount: number }[] = []
  for (const [key, val] of formData.entries()) {
    if (!key.startsWith('alloc_')) continue
    const amt = Number(val)
    if (!amt || amt <= 0) continue
    allocations.push({ invoiceId: key.slice(6), amount: amt })
  }

  if (allocations.length === 0) return actionError('Select at least one invoice to apply against.')

  const allocTotal = money(allocations.reduce((s, a) => s.plus(a.amount), new Decimal(0)))
  if (allocTotal.greaterThan(unapplied)) {
    return actionError(`Total applied (₹${allocTotal.toFixed(2)}) exceeds unapplied balance (₹${unapplied.toFixed(2)}).`)
  }

  let overApplied = false
  try {
    await prisma.$transaction(async (tx) => {
      for (const alloc of allocations) {
        // Must be an open invoice of the same customer, and not more than is due
        const inv = await tx.invoice.findFirst({
          where: { id: alloc.invoiceId, businessId: business.id, partyId: cn.partyId, status: { not: 'CANCELLED' } },
          select: { id: true, total: true, amountPaid: true },
        })
        if (!inv) throw new ApplyError('One of the invoices is not open for this customer.')
        const due = money(inv.total).minus(money(inv.amountPaid))
        if (money(alloc.amount).greaterThan(due)) {
          throw new ApplyError(`Amount exceeds what is due on a invoice (₹${due.toFixed(2)}).`)
        }
        // Check if allocation already exists — upsert
        const existing = await tx.creditNoteAllocation.findUnique({
          where: { creditNoteId_invoiceId: { creditNoteId, invoiceId: alloc.invoiceId } },
        })
        if (existing) {
          await tx.creditNoteAllocation.update({
            where: { id: existing.id },
            data: { amount: money(existing.amount).plus(money(alloc.amount)).toFixed(2) },
          })
        } else {
          await tx.creditNoteAllocation.create({
            data: {
              creditNoteId,
              invoiceId: alloc.invoiceId,
              amount: money(alloc.amount).toFixed(2),
            },
          })
        }
        await recalcInvoice(tx, alloc.invoiceId)
      }
      await recalcCreditNote(tx, creditNoteId)
      // Guard: abort transaction if concurrent request caused over-application
      const cnCheck = await tx.creditNote.findFirst({
        where: { id: creditNoteId },
        select: { total: true, amountApplied: true },
      })
      if (cnCheck && money(cnCheck.amountApplied).greaterThan(money(cnCheck.total))) {
        overApplied = true
        throw new Error('OVER_APPLIED')
      }
    })
  } catch (e) {
    if (e instanceof ApplyError) return actionError(e.message)
    if (overApplied) {
      return actionError('Credit note was modified by another session. Please refresh and try again.')
    }
    throw e
  }

  await audit({
    businessId: business.id,
    userId,
    action: 'creditnote.apply',
    entity: 'CreditNote',
    entityId: creditNoteId,
    summary: `Applied a credit note to invoices`,
  })

  revalidatePath('/credit-notes')
  revalidatePath('/receivables')
  return { status: 'success', message: 'Credit note applied.' }
}

export async function deleteCreditNoteAction(formData: FormData) {
  const { business, userId } = await requireOwnerBusiness()
  const creditNoteId = formData.get('creditNoteId') as string

  const creditNote = await prisma.creditNote.findFirst({
    where: { id: creditNoteId, businessId: business.id },
    include: { lines: true, allocations: true },
  })
  if (!creditNote) redirect('/credit-notes')
  if (periodLockError(business, creditNote.date)) redirect(`/credit-notes/${creditNoteId}?error=period-locked`)

  const affectedInvoiceIds = creditNote.allocations.map((a) => a.invoiceId)

  await prisma.$transaction(async (tx) => {
    // Reverse stock (items that were returned now leave again)
    await reverseStock(tx, {
      businessId: business.id,
      refId: creditNoteId,
      refTypes: STOCK_FAMILIES.creditNote,
      reversalRefType: 'CREDIT_NOTE_CANCELLED',
      date: todayIST(),
    })

    // Delete — cascades CreditNoteAllocation rows
    await tx.creditNote.delete({ where: { id: creditNoteId } })
    await removeSource(tx, business.id, 'CREDIT_NOTE', creditNoteId)

    // Recalc affected invoices
    for (const invoiceId of affectedInvoiceIds) {
      await recalcInvoice(tx, invoiceId)
    }
  })

  await audit({
    businessId: business.id,
    userId,
    action: 'creditnote.delete',
    entity: 'CreditNote',
    entityId: creditNoteId,
    summary: `Deleted credit note ${creditNote.number}`,
  })

  revalidatePath('/credit-notes')
  revalidatePath('/receivables')
  revalidatePath('/items')
  redirect('/credit-notes')
}
