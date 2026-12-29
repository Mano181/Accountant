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
import { debitNoteSchema } from '@/lib/schemas/debit-note'
import { type ActionState, actionError, fieldErrorsFrom } from '@/lib/action-result'
import { computeInvoice, isInterState, money } from '@/lib/gst'
import { recalcDebitNote, recalcPurchase } from '@/lib/recalc'

export async function createDebitNoteAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business, userId } = await requireBusiness()

  const raw = Object.fromEntries(formData)
  const parsed = debitNoteSchema.safeParse(raw)
  if (!parsed.success) {
    return actionError('Please correct the highlighted fields.', fieldErrorsFrom(parsed.error))
  }

  const d = parsed.data
  const lock = periodLockError(business, d.date)
  if (lock) return actionError(lock)

  const party = await prisma.party.findFirst({
    where: { id: d.partyId, businessId: business.id },
  })
  if (!party) return actionError('Select a valid supplier.', { partyId: 'Choose a supplier' })
  const ownership = await checkOwnership(business.id, { itemIds: d.lines.map((l) => l.itemId) })
  if (ownership) return actionError(ownership)

  const lines = await withUnitFactors(business.id, d.isGst ? d.lines : d.lines.map((l) => ({ ...l, gstRatePct: 0 })))
  const interState = isInterState(business.stateCode, d.placeOfSupplyState)
  const totals = computeInvoice(lines.map((l) => ({ ...l, discountPct: 0 })), interState)

  let debitNoteId = ''

  await prisma.$transaction(async (tx) => {
    const prefix = await tx.business.findUniqueOrThrow({
      where: { id: business.id },
      select: { debitNotePrefix: true },
    })
    const number = await nextDocumentNumber(tx, {
      businessId: business.id,
      series: 'DEBIT_NOTE',
      prefix: prefix.debitNotePrefix,
      date: d.date,
    })

    const debitNote = await tx.debitNote.create({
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
    debitNoteId = debitNote.id

    // Stock reversal — items returned to supplier decrease stock
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      if (!line.itemId) continue
      await moveStock(tx, {
        businessId: business.id,
        itemId: line.itemId,
        date: d.date,
        qtyDelta: baseQty(line).negated().toString(),
        // Valued at what the supplier credits (the note's taxable value), not today's average cost
        value: new Decimal(totals.lines[i].taxableValue).negated(),
        reason: 'PURCHASE_RETURN',
        refType: 'DEBIT_NOTE',
        refId: debitNote.id,
      })
    }
    await postSource(tx, business.id, 'DEBIT_NOTE', debitNote.id)
  })

  await audit({
    businessId: business.id,
    userId,
    action: 'debitnote.create',
    entity: 'DebitNote',
    entityId: debitNoteId,
    summary: `Created a debit note`,
  })

  revalidatePath('/debit-notes')
  revalidatePath('/items')
  redirect(`/debit-notes/${debitNoteId}`)
}

export async function updateDebitNoteAction(
  debitNoteId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business, userId, role } = await requireBusiness()

  const raw = Object.fromEntries(formData)
  const parsed = debitNoteSchema.safeParse(raw)
  if (!parsed.success) {
    return actionError('Please correct the highlighted fields.', fieldErrorsFrom(parsed.error))
  }

  const d = parsed.data

  const existing = await prisma.debitNote.findFirst({
    where: { id: debitNoteId, businessId: business.id },
    include: { lines: true },
  })
  if (!existing) return actionError('Debit note not found.')
  const blocked = staffEditError(role, existing.date) ?? periodLockError(business, existing.date, d.date)
  if (blocked) return actionError(blocked)

  const party = await prisma.party.findFirst({
    where: { id: d.partyId, businessId: business.id },
  })
  if (!party) return actionError('Select a valid supplier.', { partyId: 'Choose a supplier' })
  const ownership = await checkOwnership(business.id, { itemIds: d.lines.map((l) => l.itemId) })
  if (ownership) return actionError(ownership)

  const lines = await withUnitFactors(business.id, d.isGst ? d.lines : d.lines.map((l) => ({ ...l, gstRatePct: 0 })))
  const interState = isInterState(business.stateCode, d.placeOfSupplyState)
  const totals = computeInvoice(lines.map((l) => ({ ...l, discountPct: 0 })), interState)

  await prisma.$transaction(async (tx) => {
    // Reverse old stock entries (debit notes originally decremented stock, so reversal increments)
    await reverseStock(tx, {
      businessId: business.id,
      refId: debitNoteId,
      refTypes: STOCK_FAMILIES.debitNote,
      reversalRefType: 'DEBIT_NOTE_EDITED',
      date: todayIST(),
    })

    // Delete old lines
    await tx.debitNoteLine.deleteMany({ where: { debitNoteId } })

    // Create new lines + stock entries
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      await tx.debitNoteLine.create({
        data: {
          debitNoteId,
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
        await moveStock(tx, {
          businessId: business.id,
          itemId: line.itemId,
          date: d.date,
          qtyDelta: baseQty(line).negated().toString(),
          // Valued at what the supplier credits (the note's taxable value), not today's average cost
        value: new Decimal(totals.lines[i].taxableValue).negated(),
        reason: 'PURCHASE_RETURN',
          refType: 'DEBIT_NOTE',
          refId: debitNoteId,
        })
      }
    }

    // Update debit note header (number unchanged)
    await tx.debitNote.update({
      where: { id: debitNoteId },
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

    // Recompute amountApplied from existing allocations
    await recalcDebitNote(tx, debitNoteId)
    await postSource(tx, business.id, 'DEBIT_NOTE', debitNoteId)
  })

  await audit({
    businessId: business.id,
    userId,
    action: 'debitnote.update',
    entity: 'DebitNote',
    entityId: debitNoteId,
    summary: `Edited debit note ${existing.number}`,
  })

  revalidatePath('/debit-notes')
  revalidatePath('/items')
  revalidatePath(`/debit-notes/${debitNoteId}`)
  redirect(`/debit-notes/${debitNoteId}`)
}

/** Apply debit note to purchases. Form has `alloc_<purchaseId>` = amount fields. */
class ApplyError extends Error {}

export async function applyDebitNoteAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business, userId } = await requireBusiness()
  const debitNoteId = String(formData.get('debitNoteId'))

  const dn = await prisma.debitNote.findFirst({
    where: { id: debitNoteId, businessId: business.id },
  })
  if (!dn) return actionError('Debit note not found.')

  const unapplied = money(dn.total).minus(money(dn.amountApplied))
  if (unapplied.lessThanOrEqualTo(0)) return actionError('This debit note is fully applied.')

  const allocations: { purchaseId: string; amount: number }[] = []
  for (const [key, val] of formData.entries()) {
    if (!key.startsWith('alloc_')) continue
    const amt = Number(val)
    if (!amt || amt <= 0) continue
    allocations.push({ purchaseId: key.slice(6), amount: amt })
  }

  if (allocations.length === 0) return actionError('Select at least one bill to apply against.')

  const allocTotal = money(allocations.reduce((s, a) => s.plus(a.amount), new Decimal(0)))
  if (allocTotal.greaterThan(unapplied)) {
    return actionError(`Total applied (₹${allocTotal.toFixed(2)}) exceeds unapplied balance (₹${unapplied.toFixed(2)}).`)
  }

  let overApplied = false
  try {
    await prisma.$transaction(async (tx) => {
      for (const alloc of allocations) {
        // Must be an open bill of the same supplier, and not more than is due
        const pur = await tx.purchase.findFirst({
          where: { id: alloc.purchaseId, businessId: business.id, partyId: dn.partyId, status: { not: 'CANCELLED' } },
          select: { id: true, total: true, amountPaid: true },
        })
        if (!pur) throw new ApplyError('One of the bills is not open for this supplier.')
        const due = money(pur.total).minus(money(pur.amountPaid))
        if (money(alloc.amount).greaterThan(due)) {
          throw new ApplyError(`Amount exceeds what is due on a bill (₹${due.toFixed(2)}).`)
        }
        const existing = await tx.debitNoteAllocation.findUnique({
          where: { debitNoteId_purchaseId: { debitNoteId, purchaseId: alloc.purchaseId } },
        })
        if (existing) {
          await tx.debitNoteAllocation.update({
            where: { id: existing.id },
            data: { amount: money(existing.amount).plus(money(alloc.amount)).toFixed(2) },
          })
        } else {
          await tx.debitNoteAllocation.create({
            data: {
              debitNoteId,
              purchaseId: alloc.purchaseId,
              amount: money(alloc.amount).toFixed(2),
            },
          })
        }
        await recalcPurchase(tx, alloc.purchaseId)
      }
      await recalcDebitNote(tx, debitNoteId)
      // Guard: abort transaction if concurrent request caused over-application
      const dnCheck = await tx.debitNote.findFirst({
        where: { id: debitNoteId },
        select: { total: true, amountApplied: true },
      })
      if (dnCheck && money(dnCheck.amountApplied).greaterThan(money(dnCheck.total))) {
        overApplied = true
        throw new Error('OVER_APPLIED')
      }
    })
  } catch (e) {
    if (e instanceof ApplyError) return actionError(e.message)
    if (overApplied) {
      return actionError('Debit note was modified by another session. Please refresh and try again.')
    }
    throw e
  }

  await audit({
    businessId: business.id,
    userId,
    action: 'debitnote.apply',
    entity: 'DebitNote',
    entityId: debitNoteId,
    summary: `Applied a debit note to bills`,
  })

  revalidatePath('/debit-notes')
  revalidatePath('/payables')
  return { status: 'success', message: 'Debit note applied.' }
}

export async function deleteDebitNoteAction(formData: FormData) {
  const { business, userId } = await requireOwnerBusiness()
  const debitNoteId = formData.get('debitNoteId') as string

  const debitNote = await prisma.debitNote.findFirst({
    where: { id: debitNoteId, businessId: business.id },
    include: { lines: true, allocations: true },
  })
  if (!debitNote) redirect('/debit-notes')
  if (periodLockError(business, debitNote.date)) redirect(`/debit-notes/${debitNoteId}?error=period-locked`)

  const affectedPurchaseIds = debitNote.allocations.map((a) => a.purchaseId)

  await prisma.$transaction(async (tx) => {
    // Reverse stock (items go back into our inventory)
    await reverseStock(tx, {
      businessId: business.id,
      refId: debitNoteId,
      refTypes: STOCK_FAMILIES.debitNote,
      reversalRefType: 'DEBIT_NOTE_CANCELLED',
      date: todayIST(),
    })

    await tx.debitNote.delete({ where: { id: debitNoteId } })
    await removeSource(tx, business.id, 'DEBIT_NOTE', debitNoteId)

    for (const purchaseId of affectedPurchaseIds) {
      await recalcPurchase(tx, purchaseId)
    }
  })

  await audit({
    businessId: business.id,
    userId,
    action: 'debitnote.delete',
    entity: 'DebitNote',
    entityId: debitNoteId,
    summary: `Deleted debit note ${debitNote.number}`,
  })

  revalidatePath('/debit-notes')
  revalidatePath('/payables')
  revalidatePath('/items')
  redirect('/debit-notes')
}
