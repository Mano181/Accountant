'use server'

import { postSource } from '@/lib/ledger'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import Decimal from 'decimal.js'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { paymentPosting } from '@/lib/accounts'
import { requireOwnerBusiness, staffEditError } from '@/lib/roles'
import { todayIST } from '@/lib/dates'
import { moveStock, reverseStock, STOCK_FAMILIES } from '@/lib/stock'
import { invoiceSchema } from '@/lib/schemas/invoice'
import { paymentSchema, partyPaymentSchema, writeOffSchema } from '@/lib/schemas/payment'
import { type ActionState, actionError, fieldErrorsFrom } from '@/lib/action-result'
import { computeInvoice, isInterState, money } from '@/lib/gst'
import { allocateInOrder } from '@/lib/allocation'
import { recalcInvoice } from '@/lib/recalc'
import { createInvoiceCore, PeriodLockedError, OrderLinkError } from '@/lib/create-invoice'
import { recalcSaleOrder } from '@/lib/orders'
import { audit } from '@/lib/audit'
import { partyOutstanding } from '@/lib/balances'
import { periodLockError } from '@/lib/period'

class PaymentError extends Error {}

export async function createInvoiceAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business, userId } = await requireBusiness()

  const raw = Object.fromEntries(formData)
  const parsed = invoiceSchema.safeParse(raw)
  if (!parsed.success) {
    return actionError(
      'Please correct the highlighted fields.',
      fieldErrorsFrom(parsed.error),
    )
  }

  const d = parsed.data

  if (d.partyId) {
    const party = await prisma.party.findFirst({
      where: { id: d.partyId, businessId: business.id },
    })
    if (!party) {
      return actionError('Select a valid customer.', { partyId: 'Choose a customer' })
    }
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

  let created
  try {
    created = await createInvoiceCore(d, business, { userId })
  } catch (err) {
    if (err instanceof PeriodLockedError || err instanceof OrderLinkError) return actionError(err.message)
    throw err
  }
  const { invoiceId, warnings } = created

  revalidatePath('/invoices')
  revalidatePath('/items')
  revalidatePath('/dashboard')
  // Warnings never block a bill; they are shown as a notice once it is saved
  const codes: string[] = []
  if (warnings.length) codes.push('negative-stock')
  if (d.partyId) {
    const party = await prisma.party.findFirst({ where: { id: d.partyId, businessId: business.id }, select: { creditLimit: true } })
    if (party?.creditLimit) {
      const owed = (await partyOutstanding(business.id)).get(d.partyId)
      if (owed && owed.greaterThan(party.creditLimit.toString())) codes.push('over-credit-limit')
    }
  }
  if (formData.get('saveAndNew') === '1') {
    const qs = new URLSearchParams({ success: 'invoice-created', ...(codes.length ? { warning: codes.join(',') } : {}) })
    redirect(`/invoices/new?${qs}`)
  }
  redirect(`/invoices/${invoiceId}${codes.length ? `?warning=${codes.join(',')}` : ''}`)
}

/** Record payment from the invoice detail page. */
export async function recordPaymentAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business, userId } = await requireBusiness()

  const raw = Object.fromEntries(formData)
  const parsed = paymentSchema.safeParse(raw)
  if (!parsed.success) {
    return actionError(
      'Please correct the highlighted fields.',
      fieldErrorsFrom(parsed.error),
    )
  }

  const d = parsed.data

  const invoiceCheck = await prisma.invoice.findFirst({
    where: { id: d.invoiceId, businessId: business.id },
    select: { partyId: true },
  })
  if (!invoiceCheck) return actionError('That invoice no longer exists.')

  try {
    await prisma.$transaction(async (tx) => {
      // Re-fetch inside transaction to avoid race condition
      const invoice = await tx.invoice.findFirst({
        where: { id: d.invoiceId, businessId: business.id },
      })
      if (!invoice) throw new PaymentError('That invoice no longer exists.')
      if (invoice.status === 'CANCELLED') throw new PaymentError('This invoice is cancelled.')
      const due = money(invoice.total).minus(money(invoice.amountPaid))
      if (due.lessThanOrEqualTo(0)) throw new PaymentError('This invoice is already settled.')

      // Allocation amount is capped at the due amount; excess stays unallocated
      const allocAmt = Decimal.min(money(d.amount), due)

      const payment = await tx.payment.create({
        data: {
          businessId: business.id,
          partyId: invoice.partyId ?? null,
          date: d.date,
          amount: String(d.amount),
          mode: d.mode,
          ...(await paymentPosting(tx, business.id, d.mode, (formData.get('accountId') as string | null))),
          reference: d.reference ?? null,
        },
      })

      await tx.paymentAllocation.create({
        data: {
          paymentId: payment.id,
          invoiceId: d.invoiceId,
          amount: allocAmt.toFixed(2),
        },
      })

      await recalcInvoice(tx, d.invoiceId)
      await postSource(tx, business.id, 'PAYMENT', payment.id)
    })
  } catch (err) {
    if (err instanceof PaymentError) return actionError(err.message)
    throw err
  }

  await audit({
    businessId: business.id,
    userId,
    action: 'payment.record',
    entity: 'Invoice',
    entityId: d.invoiceId,
    summary: `Recorded payment of ₹${money(d.amount).toFixed(2)} (${d.mode})`,
  })

  return { status: 'success', message: 'Payment recorded.' }
}

/** Receive party payment — auto-allocate oldest-first, excess stays unallocated. */
export async function receivePartyPaymentAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business, userId } = await requireBusiness()

  const raw = Object.fromEntries(formData)
  const parsed = partyPaymentSchema.safeParse(raw)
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
  if (!party) return actionError('That customer no longer exists.')

  let n = 0
  await prisma.$transaction(async (tx) => {
    // Lock the party's open documents so two simultaneous payments can't allocate the same due
    await tx.$queryRaw`SELECT id FROM "Invoice" WHERE "partyId" = ${d.partyId} AND "businessId" = ${business.id} AND "status"::text NOT IN ('PAID', 'CANCELLED') FOR UPDATE`

    const openInvoices = await tx.invoice.findMany({
      where: { partyId: d.partyId, businessId: business.id, status: { notIn: ['PAID', 'CANCELLED'] } },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    })
    const docs = openInvoices.map((inv) => ({
      id: inv.id,
      due: money(inv.total).minus(money(inv.amountPaid)),
    }))
    const { allocations } = allocateInOrder(docs, money(d.amount))
    n = allocations.length

    const payment = await tx.payment.create({
      data: {
        businessId: business.id,
        partyId: d.partyId,
        date: d.date,
        amount: String(d.amount),
        mode: d.mode,
        ...(await paymentPosting(tx, business.id, d.mode, (formData.get('accountId') as string | null))),
        reference: d.reference ?? null,
      },
    })

    for (const alloc of allocations) {
      await tx.paymentAllocation.create({
        data: {
          paymentId: payment.id,
          invoiceId: alloc.id,
          amount: alloc.amount.toFixed(2),
        },
      })
      await recalcInvoice(tx, alloc.id)
    }
    await postSource(tx, business.id, 'PAYMENT', payment.id)
  })

  await audit({
    businessId: business.id,
    userId,
    action: 'payment.record',
    entity: 'Party',
    entityId: d.partyId,
    summary: `Received ₹${money(d.amount).toFixed(2)} (${d.mode}), allocated to ${n} invoice${n === 1 ? '' : 's'}`,
  })

  return { status: 'success', message: `Payment recorded against ${n} invoice${n === 1 ? '' : 's'}.` }
}

/**
 * Write off part of what a customer owes as a bad debt. It settles their oldest invoices like a
 * payment would, but no money moves: the amount is a cost (bad debts) in the books.
 */
export async function writeOffBadDebtAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { business, userId } = await requireOwnerBusiness()

  const parsed = writeOffSchema.safeParse(Object.fromEntries(formData))
  if (!parsed.success) return actionError('Please correct the highlighted fields.', fieldErrorsFrom(parsed.error))
  const d = parsed.data
  const lock = periodLockError(business, d.date)
  if (lock) return actionError(lock)

  const party = await prisma.party.findFirst({ where: { id: d.partyId, businessId: business.id } })
  if (!party) return actionError('That customer no longer exists.')

  const owed = (await partyOutstanding(business.id)).get(d.partyId) ?? new Decimal(0)
  if (money(d.amount).greaterThan(owed)) {
    return actionError(`You can write off at most what they owe: ₹${money(owed).toFixed(2)}.`, { amount: `At most ₹${money(owed).toFixed(2)}` })
  }

  let n = 0
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Invoice" WHERE "partyId" = ${d.partyId} AND "businessId" = ${business.id} AND "status"::text NOT IN ('PAID', 'CANCELLED') FOR UPDATE`
    const open = await tx.invoice.findMany({
      where: { partyId: d.partyId, businessId: business.id, status: { notIn: ['PAID', 'CANCELLED'] } },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    })
    const { allocations } = allocateInOrder(
      open.map((inv) => ({ id: inv.id, due: money(inv.total).minus(money(inv.amountPaid)) })),
      money(d.amount),
    )
    n = allocations.length

    const writeOff = await tx.payment.create({
      data: {
        businessId: business.id,
        partyId: d.partyId,
        date: d.date,
        amount: String(d.amount),
        mode: 'OTHER',
        writeOff: true,
        reference: 'Bad debt',
        notes: d.note ?? null,
      },
    })
    for (const alloc of allocations) {
      await tx.paymentAllocation.create({ data: { paymentId: writeOff.id, invoiceId: alloc.id, amount: alloc.amount.toFixed(2) } })
      await recalcInvoice(tx, alloc.id)
    }
    await postSource(tx, business.id, 'PAYMENT', writeOff.id)
  })

  await audit({
    businessId: business.id,
    userId,
    action: 'baddebt.writeoff',
    entity: 'Party',
    entityId: d.partyId,
    summary: `Wrote off ₹${money(d.amount).toFixed(2)} owed by ${party.name} as a bad debt (${n} invoice${n === 1 ? '' : 's'})`,
  })
  revalidatePath('/receivables')
  revalidatePath('/invoices')
  return { status: 'success', message: `₹${money(d.amount).toFixed(2)} written off.` }
}

export async function deleteInvoiceAction(formData: FormData) {
  const { business, userId } = await requireOwnerBusiness()
  const invoiceId = formData.get('invoiceId') as string

  const invoice = await prisma.invoice.findFirst({
    where: { id: invoiceId, businessId: business.id },
    include: { lines: true, allocations: true, creditAllocations: true },
  })
  if (!invoice) redirect('/invoices')
  if (invoice.status === 'CANCELLED') redirect(`/invoices/${invoiceId}`)
  if (periodLockError(business, invoice.date)) redirect(`/invoices/${invoiceId}?error=period-locked`)
  // Released payments become customer advances; a walk-in invoice has no account to hold them
  if (invoice.allocations.length > 0 && !invoice.partyId) {
    redirect(`/invoices/${invoiceId}?error=has-payments`)
  }

  await prisma.$transaction(async (tx) => {
    const affectedCreditNoteIds = invoice.creditAllocations.map((a) => a.creditNoteId)

    // Reverse stock
    const today = todayIST()
    await reverseStock(tx, {
      businessId: business.id,
      refId: invoiceId,
      refTypes: STOCK_FAMILIES.invoice,
      reversalRefType: 'INVOICE_CANCELLED',
      date: today,
    })

    // Remove payment and credit note allocations (freed back to unallocated)
    await tx.paymentAllocation.deleteMany({ where: { invoiceId } })
    await tx.creditNoteAllocation.deleteMany({ where: { invoiceId } })

    // Soft-cancel: mark as CANCELLED, clear amountPaid
    await tx.invoice.update({
      where: { id: invoiceId },
      data: { status: 'CANCELLED', amountPaid: '0' },
    })

    // Recalc affected credit notes (amountApplied decreased)
    for (const cnId of affectedCreditNoteIds) {
      await recalcCreditNote(tx, cnId)
    }
    await postSource(tx, business.id, 'INVOICE', invoiceId)
    if (invoice.saleOrderId) await recalcSaleOrder(tx, invoice.saleOrderId)
  })

  await audit({
    businessId: business.id,
    userId,
    action: 'invoice.cancel',
    entity: 'Invoice',
    entityId: invoiceId,
    summary: `Cancelled invoice ${invoice.number} (₹${money(invoice.total).toFixed(2)}${invoice.allocations.length ? `, released ${invoice.allocations.length} payment(s)` : ''})`,
  })

  revalidatePath('/invoices')
  revalidatePath('/items')
  revalidatePath('/dashboard')
  redirect('/invoices?success=invoice-cancelled')
}

import { recalcCreditNote } from '@/lib/recalc'

export async function bulkMarkPaidAction(formData: FormData) {
  const { business, userId } = await requireBusiness()
  const ids = (formData.getAll('ids') as string[]).filter(Boolean)
  if (!ids.length) redirect('/invoices')

  const today = todayIST()

  for (const id of ids) {
    await prisma.$transaction(async (tx) => {
      // Read the due amount inside the transaction so a concurrent payment can't be double-counted
      const inv = await tx.invoice.findFirst({
        where: { id, businessId: business.id, status: { in: ['UNPAID', 'PARTIAL'] } },
        select: { id: true, total: true, amountPaid: true, partyId: true },
      })
      if (!inv) return
      const remaining = money(inv.total).minus(money(inv.amountPaid))
      if (remaining.lessThanOrEqualTo(0)) return

      const payment = await tx.payment.create({
        data: {
          businessId: business.id,
          partyId: inv.partyId ?? null,
          date: today,
          amount: remaining.toFixed(2),
          mode: 'CASH',
          ...(await paymentPosting(tx, business.id, 'CASH', null)),
        },
      })
      await tx.paymentAllocation.create({
        data: {
          paymentId: payment.id,
          invoiceId: inv.id,
          amount: remaining.toFixed(2),
        },
      })
      await recalcInvoice(tx, inv.id)
      await postSource(tx, business.id, 'PAYMENT', payment.id)
    })
  }

  await audit({
    businessId: business.id,
    userId,
    action: 'payment.bulk',
    entity: 'Invoice',
    summary: `Marked ${ids.length} invoice${ids.length === 1 ? '' : 's'} as paid in cash`,
  })

  revalidatePath('/invoices')
  revalidatePath('/receivables')
  revalidatePath('/payments')
  revalidatePath('/dashboard')
  redirect('/invoices?success=invoices-marked-paid')
}

export async function updateInvoiceAction(
  invoiceId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business, userId, role } = await requireBusiness()

  const raw = Object.fromEntries(formData)
  const parsed = invoiceSchema.safeParse(raw)
  if (!parsed.success) {
    return actionError('Please correct the highlighted fields.', fieldErrorsFrom(parsed.error))
  }

  const d = parsed.data

  const existing = await prisma.invoice.findFirst({
    where: { id: invoiceId, businessId: business.id },
    include: { lines: true, _count: { select: { allocations: true } } },
  })
  if (!existing) return actionError('Invoice not found.')
  if (existing.status === 'CANCELLED') return actionError('A cancelled invoice cannot be edited.')
  const blocked = staffEditError(role, existing.date) ?? periodLockError(business, existing.date, d.date)
  if (blocked) return actionError(blocked)

  if (d.partyId) {
    const party = await prisma.party.findFirst({ where: { id: d.partyId, businessId: business.id } })
    if (!party) return actionError('Select a valid customer.', { partyId: 'Choose a customer' })
  }

  const itemIds = d.lines.map((l) => l.itemId).filter(Boolean) as string[]
  if (itemIds.length > 0) {
    const items = await prisma.item.findMany({ where: { id: { in: itemIds }, businessId: business.id } })
    if (items.length !== new Set(itemIds).size) {
      return actionError('One of the selected items no longer exists.')
    }
  }

  const lines = d.isGst ? d.lines : d.lines.map((l) => ({ ...l, gstRatePct: 0 }))
  const interState = isInterState(business.stateCode, d.placeOfSupplyState)
  const totals = computeInvoice(lines, interState)

  if (existing._count.allocations > 0) {
    if ((d.partyId ?? null) !== (existing.partyId ?? null)) {
      return actionError('The customer cannot be changed once a payment is recorded.')
    }
    if (d.isGst !== existing.isGst) {
      return actionError('GST and non-GST cannot be switched once a payment is recorded.')
    }
    if (totals.total.lessThan(money(existing.amountPaid))) {
      return actionError(
        `The total cannot be less than the ₹${money(existing.amountPaid).toFixed(2)} already received.`,
      )
    }
  }

  const today = todayIST()
  await prisma.$transaction(async (tx) => {
    // Reverse stock for old lines
    await reverseStock(tx, {
      businessId: business.id,
      refId: invoiceId,
      refTypes: STOCK_FAMILIES.invoice,
      reversalRefType: 'INVOICE_EDITED',
      date: today,
    })

    // Delete old lines
    await tx.invoiceLine.deleteMany({ where: { invoiceId } })

    // Create new lines + stock entries (atomic stock check)
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      await tx.invoiceLine.create({
        data: {
          invoiceId,
          itemId: line.itemId ?? null,
          description: line.description,
          hsnCode: line.hsnCode ?? null,
          qty: String(line.qty),
          unit: line.unit,
          rate: String(line.rate),
          discountPct: String(line.discountPct),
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
          qtyDelta: new Decimal(line.qty).negated(),
          date: d.date,
          reason: 'SALE',
          refType: 'INVOICE',
          refId: invoiceId,
        })
      }
    }

    // Update invoice header fields
    await tx.invoice.update({
      where: { id: invoiceId },
      data: {
        partyId: d.partyId ?? null,
        date: d.date,
        dueDate: d.dueDate ?? null,
        placeOfSupplyState: d.placeOfSupplyState,
        isInterState: interState,
        isGst: d.isGst,
        subTotal: totals.subTotal.toString(),
        discountAmt: totals.discountAmt.toString(),
        cgstAmt: totals.cgstAmt.toString(),
        sgstAmt: totals.sgstAmt.toString(),
        igstAmt: totals.igstAmt.toString(),
        roundOff: totals.roundOff.toString(),
        total: totals.total.toString(),
        notes: d.notes ?? null,
        ewayBillNo: d.ewayBillNo ?? null,
      },
    })

    // Recalc amountPaid + status from existing allocations (capped at new total)
    await recalcInvoice(tx, invoiceId)
    await postSource(tx, business.id, 'INVOICE', invoiceId)
    if (existing.saleOrderId) await recalcSaleOrder(tx, existing.saleOrderId)
  })

  await audit({
    businessId: business.id,
    userId,
    action: 'invoice.update',
    entity: 'Invoice',
    entityId: invoiceId,
    summary: `Edited invoice ${existing.number} (total now ₹${totals.total.toFixed(2)})`,
  })

  revalidatePath('/invoices')
  revalidatePath('/items')
  revalidatePath(`/invoices/${invoiceId}`)
  redirect(`/invoices/${invoiceId}`)
}
