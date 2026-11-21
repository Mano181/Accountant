'use server'

import { revalidatePath } from 'next/cache'
import Decimal from 'decimal.js'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { posSaleSchema } from '@/lib/schemas/pos'
import { computeInvoice, isInterState, money } from '@/lib/gst'
import { recalcInvoice } from '@/lib/recalc'

class StockError extends Error {}

type POSSaleResult =
  | { ok: true; invoiceId: string; invoiceNumber: string }
  | { ok: false; error: string }

export async function completePOSSaleAction(input: unknown): Promise<POSSaleResult> {
  const { business } = await requireBusiness()

  const parsed = posSaleSchema.safeParse(input)
  if (!parsed.success) {
    const first = parsed.error.issues[0]
    return { ok: false, error: first?.message ?? 'Invalid input.' }
  }

  const d = parsed.data

  // Validate tender total >= invoice total
  const interState = isInterState(business.stateCode, d.placeOfSupplyState)
  const lines = d.isGst ? d.lines : d.lines.map((l) => ({ ...l, gstRatePct: 0 }))
  const totals = computeInvoice(lines, interState)

  const tenderTotal = d.tenders.reduce((sum, t) => sum.plus(t.amount), new Decimal(0))
  if (tenderTotal.lessThan(totals.total)) {
    return {
      ok: false,
      error: `Payment total (₹${tenderTotal.toFixed(2)}) is less than invoice total (₹${totals.total.toFixed(2)}).`,
    }
  }

  let invoiceId = ''
  let invoiceNumber = ''

  try {
    await prisma.$transaction(async (tx) => {
      // Atomic counter increment
      const biz = await tx.business.update({
        where: { id: business.id },
        data: d.isGst
          ? { nextInvoiceNo: { increment: 1 } }
          : { nextNonGstNo: { increment: 1 } },
        select: {
          nextInvoiceNo: true,
          nextNonGstNo: true,
          invoicePrefix: true,
          nonGstPrefix: true,
        },
      })

      const counter = d.isGst ? biz.nextInvoiceNo - 1 : biz.nextNonGstNo - 1
      const prefix = d.isGst ? biz.invoicePrefix : biz.nonGstPrefix
      invoiceNumber = `${prefix}${counter}`

      // Create invoice with lines
      const invoice = await tx.invoice.create({
        data: {
          businessId: business.id,
          partyId: d.partyId ?? null,
          number: invoiceNumber,
          isGst: d.isGst,
          date: new Date(),
          placeOfSupplyState: d.placeOfSupplyState,
          isInterState: interState,
          subTotal: totals.subTotal.toString(),
          discountAmt: totals.discountAmt.toString(),
          cgstAmt: totals.cgstAmt.toString(),
          sgstAmt: totals.sgstAmt.toString(),
          igstAmt: totals.igstAmt.toString(),
          roundOff: totals.roundOff.toString(),
          total: totals.total.toString(),
          amountPaid: totals.total.toString(),
          status: 'PAID',
          lines: {
            create: lines.map((line, i) => ({
              itemId: line.itemId,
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
            })),
          },
        },
      })

      invoiceId = invoice.id

      // Atomic stock decrement per line
      for (const line of lines) {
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
            date: new Date(),
            qtyDelta: new Decimal(line.qty).negated().toString(),
            reason: 'SALE',
            refType: 'INVOICE',
            refId: invoice.id,
          },
        })
      }

      // Create payment record(s) — one per tender
      // Allocate invoice total across tenders in order
      let remaining = money(totals.total)
      for (const tender of d.tenders) {
        if (remaining.lessThanOrEqualTo(0)) break
        const allocAmt = Decimal.min(money(tender.amount), remaining)
        const payment = await tx.payment.create({
          data: {
            businessId: business.id,
            partyId: d.partyId ?? null,
            date: new Date(),
            amount: String(tender.amount),
            mode: tender.mode,
            reference: tender.reference ?? undefined,
          },
        })
        await tx.paymentAllocation.create({
          data: {
            paymentId: payment.id,
            invoiceId: invoice.id,
            amount: allocAmt.toFixed(2),
          },
        })
        remaining = remaining.minus(allocAmt)
      }

      // Recalc to ensure amountPaid + status are correct
      await recalcInvoice(tx, invoice.id)
    })
  } catch (err) {
    if (err instanceof StockError) return { ok: false, error: err.message }
    throw err
  }

  revalidatePath('/invoices')
  revalidatePath('/items')
  revalidatePath('/dashboard')

  return { ok: true, invoiceId, invoiceNumber }
}
