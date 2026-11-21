import Decimal from 'decimal.js'
import { prisma } from './db'
import { type InvoiceInput } from './schemas/invoice'
import { computeInvoice, isInterState } from './gst'
import type { ActiveBusiness } from './tenant'

export class InvoiceStockError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InvoiceStockError'
  }
}

/** Core invoice creation — shared by Server Action and API sync route. */
export async function createInvoiceCore(
  d: InvoiceInput,
  business: ActiveBusiness,
): Promise<string> {
  const lines = d.isGst
    ? d.lines
    : d.lines.map((l) => ({ ...l, gstRatePct: 0 }))

  const interState = isInterState(business.stateCode, d.placeOfSupplyState)
  const totals = computeInvoice(lines, interState)

  let invoiceId = ''

  await prisma.$transaction(async (tx) => {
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
    const number = `${prefix}${counter}`

    const invoice = await tx.invoice.create({
      data: {
        businessId: business.id,
        partyId: d.partyId ?? undefined,
        number,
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

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      if (!line.itemId) continue

      const updated = await tx.item.updateMany({
        where: { id: line.itemId, stockQty: { gte: line.qty } },
        data: { stockQty: { decrement: line.qty } },
      })
      if (updated.count === 0) {
        const item = await tx.item.findUnique({
          where: { id: line.itemId },
          select: { name: true, stockQty: true },
        })
        throw new InvoiceStockError(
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
          refId: invoice.id,
        },
      })
    }
  })

  return invoiceId
}
