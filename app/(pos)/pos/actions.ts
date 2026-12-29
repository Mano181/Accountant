'use server'

import { withUnitFactors } from '@/lib/item-units'
import { baseQty } from '@/lib/units'
import { postSource } from '@/lib/ledger'
import { revalidatePath } from 'next/cache'
import Decimal from 'decimal.js'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { paymentPosting } from '@/lib/accounts'
import { posSaleSchema } from '@/lib/schemas/pos'
import { computeInvoice, isInterState, money } from '@/lib/gst'
import { recalcInvoice } from '@/lib/recalc'
import { checkOwnership } from '@/lib/guards'
import { moveStock, negativeStockWarning, type StockMoveResult } from '@/lib/stock'
import { todayIST } from '@/lib/dates'
import { audit } from '@/lib/audit'
import { nextDocumentNumber } from '@/lib/numbering'
import { periodLockError } from '@/lib/period'

type POSSaleResult =
  | { ok: true; invoiceId: string; invoiceNumber: string; warning?: string }
  | { ok: false; error: string }

export async function completePOSSaleAction(input: unknown): Promise<POSSaleResult> {
  const { business, userId } = await requireBusiness()

  const parsed = posSaleSchema.safeParse(input)
  if (!parsed.success) {
    const first = parsed.error.issues[0]
    return { ok: false, error: first?.message ?? 'Invalid input.' }
  }

  const d = parsed.data

  const ownership = await checkOwnership(business.id, {
    partyId: d.partyId,
    itemIds: d.lines.map((l) => l.itemId),
  })
  if (ownership) return { ok: false, error: ownership }

  const lock = periodLockError(business, todayIST())
  if (lock) return { ok: false, error: lock }

  // Validate tender total >= invoice total
  const interState = isInterState(business.stateCode, d.placeOfSupplyState)
  const lines = await withUnitFactors(business.id, d.isGst ? d.lines : d.lines.map((l) => ({ ...l, gstRatePct: 0 })))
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
  const moves: StockMoveResult[] = []
  const today = todayIST()

  await prisma.$transaction(async (tx) => {
      // FY-wise series (INV/26-27/0001); the GST and non-GST bills have separate counters
      const prefixes = await tx.business.findUniqueOrThrow({
        where: { id: business.id },
        select: { invoicePrefix: true, nonGstPrefix: true },
      })
      invoiceNumber = await nextDocumentNumber(tx, {
        businessId: business.id,
        series: d.isGst ? 'INVOICE' : 'NONGST',
        prefix: d.isGst ? prefixes.invoicePrefix : prefixes.nonGstPrefix,
        date: today,
      })

      // Create invoice with lines
      const invoice = await tx.invoice.create({
        data: {
          businessId: business.id,
          partyId: d.partyId ?? null,
          createdById: userId,
          number: invoiceNumber,
          isGst: d.isGst,
          date: today,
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
              unitFactor: line.unitFactor,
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

      // Stock moves through the shared helper; negative stock is allowed with a warning
      for (const line of lines) {
        moves.push(
          await moveStock(tx, {
            businessId: business.id,
            itemId: line.itemId,
            qtyDelta: baseQty(line).negated(),
            date: today,
            reason: 'SALE',
            refType: 'INVOICE',
            refId: invoice.id,
          }),
        )
      }

      // Create payment record(s) — one per tender
      // Allocate invoice total across tenders in order
      let remaining = money(totals.total)
      for (const tender of d.tenders) {
        if (remaining.lessThanOrEqualTo(0)) break
        // Only what pays the bill is recorded; cash handed over beyond it is change, not an advance
        const allocAmt = Decimal.min(money(tender.amount), remaining)
        const payment = await tx.payment.create({
          data: {
            businessId: business.id,
            partyId: d.partyId ?? null,
            date: today,
            amount: allocAmt.toFixed(2),
            mode: tender.mode,
            ...(await paymentPosting(tx, business.id, tender.mode, null)),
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
        await postSource(tx, business.id, 'PAYMENT', payment.id)
        remaining = remaining.minus(allocAmt)
      }

      // Recalc to ensure amountPaid + status are correct
      await recalcInvoice(tx, invoice.id)
      await postSource(tx, business.id, 'INVOICE', invoice.id)
  })

  revalidatePath('/invoices')
  revalidatePath('/items')
  revalidatePath('/dashboard')

  await audit({
    businessId: business.id,
    userId,
    action: 'invoice.create',
    entity: 'Invoice',
    entityId: invoiceId,
    summary: `POS sale ${invoiceNumber} (₹${totals.total.toFixed(2)})`,
  })

  const warn = negativeStockWarning(moves)
  return {
    ok: true,
    invoiceId,
    invoiceNumber,
    warning: warn ? `Stock is now below zero for: ${warn}.` : undefined,
  }
}
