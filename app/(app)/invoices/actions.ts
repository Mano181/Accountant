'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import Decimal from 'decimal.js'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { invoiceSchema } from '@/lib/schemas/invoice'
import { paymentSchema, partyPaymentSchema } from '@/lib/schemas/payment'
import { type ActionState, actionError, fieldErrorsFrom } from '@/lib/action-result'
import { computeInvoice, isInterState, money } from '@/lib/gst'
import { allocateInOrder } from '@/lib/allocation'
import { recalcInvoice } from '@/lib/recalc'
import { createInvoiceCore, InvoiceStockError } from '@/lib/create-invoice'

class StockError extends Error {}

export async function createInvoiceAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business } = await requireBusiness()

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

  let invoiceId = ''
  try {
    invoiceId = await createInvoiceCore(d, business)
  } catch (err) {
    if (err instanceof InvoiceStockError) return actionError(err.message)
    throw err
  }

  revalidatePath('/invoices')
  revalidatePath('/items')
  revalidatePath('/dashboard')
  redirect(`/invoices/${invoiceId}`)
}

/** Record payment from the invoice detail page. */
export async function recordPaymentAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business } = await requireBusiness()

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

  await prisma.$transaction(async (tx) => {
    // Re-fetch inside transaction to avoid race condition
    const invoice = await tx.invoice.findFirst({
      where: { id: d.invoiceId, businessId: business.id },
    })
    if (!invoice) return
    const due = money(invoice.total).minus(money(invoice.amountPaid))
    if (due.lessThanOrEqualTo(0)) return

    // Allocation amount is capped at the due amount; excess stays unallocated
    const allocAmt = Decimal.min(money(d.amount), due)

    const payment = await tx.payment.create({
      data: {
        businessId: business.id,
        partyId: invoice.partyId ?? null,
        date: d.date,
        amount: String(d.amount),
        mode: d.mode,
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
  })

  return { status: 'success', message: 'Payment recorded.' }
}

/** Receive party payment — auto-allocate oldest-first, excess stays unallocated. */
export async function receivePartyPaymentAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business } = await requireBusiness()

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

  const openInvoices = await prisma.invoice.findMany({
    where: { partyId: d.partyId, businessId: business.id, status: { notIn: ['PAID', 'CANCELLED'] } },
    orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
  })

  const docs = openInvoices.map((inv) => ({
    id: inv.id,
    due: money(inv.total).minus(money(inv.amountPaid)),
  }))

  const { allocations } = allocateInOrder(docs, money(d.amount))

  await prisma.$transaction(async (tx) => {
    const payment = await tx.payment.create({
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
      await tx.paymentAllocation.create({
        data: {
          paymentId: payment.id,
          invoiceId: alloc.id,
          amount: alloc.amount.toFixed(2),
        },
      })
      await recalcInvoice(tx, alloc.id)
    }
  })

  const n = allocations.length
  return { status: 'success', message: `Payment recorded against ${n} invoice${n === 1 ? '' : 's'}.` }
}

export async function deleteInvoiceAction(formData: FormData) {
  const { business } = await requireBusiness()
  const invoiceId = formData.get('invoiceId') as string

  const invoice = await prisma.invoice.findFirst({
    where: { id: invoiceId, businessId: business.id },
    include: { lines: true, allocations: true, creditAllocations: true },
  })
  if (!invoice) redirect('/invoices')
  if (invoice.status === 'CANCELLED') redirect(`/invoices/${invoiceId}`)

  await prisma.$transaction(async (tx) => {
    const affectedCreditNoteIds = invoice.creditAllocations.map((a) => a.creditNoteId)

    // Reverse stock
    for (const line of invoice.lines) {
      if (!line.itemId) continue
      await tx.stockLedger.create({
        data: {
          businessId: business.id,
          itemId: line.itemId,
          date: new Date(),
          qtyDelta: line.qty.toString(),
          reason: 'ADJUSTMENT',
          refType: 'INVOICE_CANCELLED',
          refId: invoiceId,
        },
      })
      await tx.item.update({
        where: { id: line.itemId },
        data: { stockQty: { increment: Number(line.qty) } },
      })
    }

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
  })

  revalidatePath('/invoices')
  revalidatePath('/items')
  revalidatePath('/dashboard')
  redirect('/invoices?success=invoice-cancelled')
}

import { recalcCreditNote } from '@/lib/recalc'

export async function bulkMarkPaidAction(formData: FormData) {
  const { business } = await requireBusiness()
  const ids = (formData.getAll('ids') as string[]).filter(Boolean)
  if (!ids.length) redirect('/invoices')

  const invoices = await prisma.invoice.findMany({
    where: { id: { in: ids }, businessId: business.id, status: { in: ['UNPAID', 'PARTIAL'] } },
    select: { id: true, total: true, amountPaid: true, partyId: true },
  })

  for (const inv of invoices) {
    const remaining = new Decimal(inv.total).minus(new Decimal(inv.amountPaid))
    if (remaining.lessThanOrEqualTo(0)) continue

    await prisma.$transaction(async (tx) => {
      const payment = await tx.payment.create({
        data: {
          businessId: business.id,
          partyId: inv.partyId ?? null,
          date: new Date(),
          amount: money(remaining).toFixed(2),
          mode: 'CASH',
        },
      })
      await tx.paymentAllocation.create({
        data: {
          paymentId: payment.id,
          invoiceId: inv.id,
          amount: money(remaining).toFixed(2),
        },
      })
      await recalcInvoice(tx, inv.id)
    })
  }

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
  const { business } = await requireBusiness()

  const raw = Object.fromEntries(formData)
  const parsed = invoiceSchema.safeParse(raw)
  if (!parsed.success) {
    return actionError('Please correct the highlighted fields.', fieldErrorsFrom(parsed.error))
  }

  const d = parsed.data

  const existing = await prisma.invoice.findFirst({
    where: { id: invoiceId, businessId: business.id },
    include: { lines: true },
  })
  if (!existing) return actionError('Invoice not found.')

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

  try {
  await prisma.$transaction(async (tx) => {
    // Reverse stock for old lines
    for (const line of existing.lines) {
      if (!line.itemId) continue
      await tx.stockLedger.create({
        data: {
          businessId: business.id,
          itemId: line.itemId,
          date: new Date(),
          qtyDelta: line.qty.toString(),
          reason: 'ADJUSTMENT',
          refType: 'INVOICE_EDITED',
          refId: invoiceId,
        },
      })
      await tx.item.update({
        where: { id: line.itemId },
        data: { stockQty: { increment: Number(line.qty) } },
      })
    }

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
        const updated = await tx.item.updateMany({
          where: { id: line.itemId, stockQty: { gte: line.qty } },
          data: { stockQty: { decrement: line.qty } },
        })
        if (updated.count === 0) {
          const item = await tx.item.findUnique({
            where: { id: line.itemId },
            select: { name: true, stockQty: true },
          })
          throw new StockError(
            `Not enough stock for "${item?.name}". Available: ${item?.stockQty}, required: ${line.qty}.`,
          )
        }
        await tx.stockLedger.create({
          data: {
            businessId: business.id,
            itemId: line.itemId,
            date: d.date,
            qtyDelta: new Decimal(line.qty).negated().toString(),
            reason: 'SALE',
            refType: 'INVOICE',
            refId: invoiceId,
          },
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
      },
    })

    // Recalc amountPaid + status from existing allocations (capped at new total)
    await recalcInvoice(tx, invoiceId)
  })
  } catch (err) {
    if (err instanceof StockError) return actionError(err.message)
    throw err
  }

  revalidatePath('/invoices')
  revalidatePath('/items')
  revalidatePath(`/invoices/${invoiceId}`)
  redirect(`/invoices/${invoiceId}`)
}
