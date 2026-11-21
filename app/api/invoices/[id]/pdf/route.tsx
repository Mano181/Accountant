export const runtime = 'nodejs'

import { renderToBuffer } from '@react-pdf/renderer'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { InvoicePdf } from '@/components/invoice-pdf'
import React from 'react'

export async function GET(
  _req: Request,
  props: { params: Promise<{ id: string }> },
) {
  const { id } = await props.params
  const { business } = await requireBusiness()

  const invoice = await prisma.invoice.findFirst({
    where: { id, businessId: business.id },
    include: {
      party: true,
      lines: { orderBy: { id: 'asc' } },
    },
  })

  if (!invoice) {
    return new Response('Not found', { status: 404 })
  }

  const dateOpts: Intl.DateTimeFormatOptions = { day: '2-digit', month: 'short', year: 'numeric' }
  const fmtDate = (d: Date) => d.toLocaleDateString('en-IN', dateOpts)

  const buffer = await renderToBuffer(
    <InvoicePdf
      business={{
        name: business.name,
        address: business.address,
        phone: business.phone,
        email: business.email,
        gstin: business.gstin,
        stateCode: business.stateCode,
        invoicePrefix: business.invoicePrefix,
        nonGstPrefix: business.nonGstPrefix,
      }}
      party={{
        name: invoice.party?.name ?? 'Walk-in Customer',
        billingAddress: invoice.party?.billingAddress ?? null,
        phone: invoice.party?.phone ?? null,
        gstin: invoice.party?.gstin ?? null,
        stateCode: invoice.party?.stateCode ?? null,
      }}
      number={invoice.number}
      isGst={invoice.isGst}
      date={fmtDate(invoice.date)}
      dueDate={invoice.dueDate ? fmtDate(invoice.dueDate) : null}
      placeOfSupplyState={invoice.placeOfSupplyState}
      isInterState={invoice.isInterState}
      subTotal={String(invoice.subTotal)}
      discountAmt={String(invoice.discountAmt)}
      cgstAmt={String(invoice.cgstAmt)}
      sgstAmt={String(invoice.sgstAmt)}
      igstAmt={String(invoice.igstAmt)}
      roundOff={String(invoice.roundOff)}
      total={String(invoice.total)}
      amountPaid={String(invoice.amountPaid)}
      notes={invoice.notes}
      lines={invoice.lines.map((l) => ({
        description: l.description,
        hsnCode: l.hsnCode,
        qty: String(l.qty),
        unit: l.unit,
        rate: String(l.rate),
        discountPct: String(l.discountPct),
        gstRatePct: String(l.gstRatePct),
        taxableValue: String(l.taxableValue),
        cgstAmt: String(l.cgstAmt),
        sgstAmt: String(l.sgstAmt),
        igstAmt: String(l.igstAmt),
        lineTotal: String(l.lineTotal),
      }))}
    />,
  )

  const safeNumber = invoice.number.replace(/[^A-Za-z0-9\-_]/g, '')
  return new Response(buffer as unknown as BodyInit, {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${safeNumber}.pdf"`,
      'Cache-Control': 'no-store',
    },
  })
}
