import { Prisma } from '@prisma/client'
import { postSource } from '@/lib/ledger'
import { recalcSaleOrder } from '@/lib/orders'
import Decimal from 'decimal.js'
import { prisma } from './db'
import { moveStock, negativeStockWarning, type StockMoveResult } from './stock'
import { type InvoiceInput } from './schemas/invoice'
import { computeInvoice, isInterState } from './gst'
import type { ActiveBusiness } from './tenant'
import { audit } from './audit'
import { nextDocumentNumber } from './numbering'
import { periodLockError } from './period'

/** The invoice date falls in a period the owner has locked. */
export class PeriodLockedError extends Error {}

/** The sale order an invoice names can't be used: it isn't this business's, is finished, or belongs to another customer. */
export class OrderLinkError extends Error {}

export interface CreateInvoiceResult {
  invoiceId: string
  /** Non-blocking notices, e.g. items that went below zero stock. */
  warnings: string[]
  /** True when this clientId had already been synced and the existing invoice was returned. */
  duplicate: boolean
}

/**
 * Core invoice creation — shared by Server Action and API sync route.
 * Negative stock is allowed (returned as a warning). A repeated `clientId` returns the
 * existing invoice, so offline-sync retries never create a duplicate or move stock twice.
 */
export async function createInvoiceCore(
  d: InvoiceInput,
  business: ActiveBusiness,
  actor?: { userId: string },
): Promise<CreateInvoiceResult> {
  if (d.clientId) {
    const existing = await prisma.invoice.findFirst({
      where: { businessId: business.id, clientId: d.clientId },
      select: { id: true },
    })
    if (existing) return { invoiceId: existing.id, warnings: [], duplicate: true }
  }

  const lock = periodLockError(business, d.date)
  if (lock) throw new PeriodLockedError(lock)

  const lines = d.isGst
    ? d.lines
    : d.lines.map((l) => ({ ...l, gstRatePct: 0 }))

  const interState = isInterState(business.stateCode, d.placeOfSupplyState)
  const totals = computeInvoice(lines, interState)

  let invoiceId = ''
  const moves: StockMoveResult[] = []

  try {
  await prisma.$transaction(async (tx) => {
    if (d.saleOrderId) {
      const order = await tx.saleOrder.findFirst({ where: { id: d.saleOrderId, businessId: business.id }, select: { status: true, partyId: true } })
      if (!order) throw new OrderLinkError('That sale order no longer exists.')
      if (order.status === 'CANCELLED') throw new OrderLinkError('That sale order is cancelled.')
      if (order.status === 'CLOSED') throw new OrderLinkError('That sale order is already fully billed.')
      if (order.partyId !== d.partyId) throw new OrderLinkError('That sale order belongs to a different customer.')
    }

    // FY-wise series (INV/26-27/0001); the GST and non-GST bills have separate counters
    const prefixes = await tx.business.findUniqueOrThrow({
      where: { id: business.id },
      select: { invoicePrefix: true, nonGstPrefix: true },
    })
    const number = await nextDocumentNumber(tx, {
      businessId: business.id,
      series: d.isGst ? 'INVOICE' : 'NONGST',
      prefix: d.isGst ? prefixes.invoicePrefix : prefixes.nonGstPrefix,
      date: d.date,
    })

    const invoice = await tx.invoice.create({
      data: {
        businessId: business.id,
        partyId: d.partyId ?? undefined,
        number,
        clientId: d.clientId ?? null,
        createdById: actor?.userId ?? null,
        isGst: d.isGst,
        date: d.date,
        dueDate: d.dueDate ?? null,
        placeOfSupplyState: d.placeOfSupplyState,
        isInterState: interState,
        subTotal: totals.subTotal.toString(),
        discountAmt: totals.discountAmt.toString(),
        cgstAmt: totals.cgstAmt.toString(),
        sgstAmt: totals.sgstAmt.toString(),
        igstAmt: totals.igstAmt.toString(),
        roundOff: totals.roundOff.toString(),
        total: totals.total.toString(),
        amountPaid: '0',
        status: 'UNPAID',
        notes: d.notes ?? null,
        ewayBillNo: d.ewayBillNo ?? null,
        saleOrderId: d.saleOrderId ?? null,
        lines: {
          create: lines.map((line, i) => ({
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
          })),
        },
      },
    })

    invoiceId = invoice.id

    for (const line of lines) {
      if (!line.itemId) continue
      moves.push(
        await moveStock(tx, {
          businessId: business.id,
          itemId: line.itemId,
          qtyDelta: new Decimal(line.qty).negated(),
          date: d.date,
          reason: 'SALE',
          refType: 'INVOICE',
          refId: invoice.id,
        }),
      )
    }
    await postSource(tx, business.id, 'INVOICE', invoice.id)
    if (d.saleOrderId) await recalcSaleOrder(tx, d.saleOrderId)
  })
  } catch (err) {
    // A concurrent retry with the same clientId lost the race on the unique index.
    if (d.clientId && err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      const existing = await prisma.invoice.findFirst({
        where: { businessId: business.id, clientId: d.clientId },
        select: { id: true },
      })
      if (existing) return { invoiceId: existing.id, warnings: [], duplicate: true }
    }
    throw err
  }

  await audit({
    businessId: business.id,
    userId: actor?.userId,
    action: 'invoice.create',
    entity: 'Invoice',
    entityId: invoiceId,
    summary: `Created invoice (total ₹${totals.total.toFixed(2)})`,
  })

  const warn = negativeStockWarning(moves)
  return {
    invoiceId,
    warnings: warn ? [`Stock is now below zero for: ${warn}. Record the purchase or adjust stock.`] : [],
    duplicate: false,
  }
}
