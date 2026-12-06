export const runtime = 'nodejs'

import { renderToBuffer } from '@react-pdf/renderer'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { InvoicePdf } from '@/components/invoice-pdf'
import React from 'react'
import QRCode from 'qrcode'
import { money } from '@/lib/gst'
import { loadPrintSettings } from '@/lib/invoice-print'

const COPY_LABELS = {
  original: 'ORIGINAL FOR RECIPIENT',
  duplicate: 'DUPLICATE FOR TRANSPORTER',
  triplicate: 'TRIPLICATE FOR SUPPLIER',
} as const

/** What the settings page's "preview" shows when the business has no invoice yet. */
function sampleInvoice(businessState: string) {
  const line = (description: string, hsnCode: string, qty: number, unit: string, rate: number, discountPct: number) => {
    const taxable = qty * rate * (1 - discountPct / 100)
    return {
      id: description, description, hsnCode, qty, unit, rate, discountPct, gstRatePct: 18,
      taxableValue: taxable.toFixed(2), cgstAmt: (taxable * 0.09).toFixed(2), sgstAmt: (taxable * 0.09).toFixed(2),
      igstAmt: '0.00', lineTotal: (taxable * 1.18).toFixed(2),
    }
  }
  const lines = [
    line('LED bulb 9W', '85395000', 20, 'Nos', 90, 10),
    line('Copper wire 1.5 sq mm (90 m coil)', '85444999', 4, 'Coil', 1850, 0),
    line('Ceiling fan 1200 mm', '84145110', 2, 'Nos', 2400, 5),
  ]
  const sum = (k: 'taxableValue' | 'cgstAmt' | 'sgstAmt') => lines.reduce((t, l) => t + Number(l[k]), 0)
  const total = Math.round(sum('taxableValue') + sum('cgstAmt') + sum('sgstAmt'))
  return {
    number: 'INV/26-27/0001', isGst: true, date: new Date(), dueDate: null, placeOfSupplyState: businessState, isInterState: false,
    subTotal: sum('taxableValue').toFixed(2), discountAmt: '0', cgstAmt: sum('cgstAmt').toFixed(2), sgstAmt: sum('sgstAmt').toFixed(2),
    igstAmt: '0', total: String(total),
    roundOff: (total - (sum('taxableValue') + sum('cgstAmt') + sum('sgstAmt'))).toFixed(2),
    amountPaid: '0', status: 'ISSUED', notes: 'Sample invoice to preview your print settings.', ewayBillNo: null, party: null, lines,
  }
}

export async function GET(
  req: Request,
  props: { params: Promise<{ id: string }> },
) {
  const { id } = await props.params
  const { business } = await requireBusiness()

  const invoice = id === 'sample'
    ? sampleInvoice(business.stateCode)
    : await prisma.invoice.findFirst({
        where: { id, businessId: business.id },
        include: {
          party: true,
          lines: { orderBy: { id: 'asc' } },
        },
      })

  if (!invoice) {
    return new Response('Not found', { status: 404 })
  }

  // ?copy=original (default) | duplicate | triplicate | all
  const query = new URL(req.url).searchParams
  const copyParam = query.get('copy') ?? 'original'
  const copies =
    copyParam === 'all'
      ? Object.values(COPY_LABELS)
      : [COPY_LABELS[copyParam as keyof typeof COPY_LABELS] ?? COPY_LABELS.original]

  // ?theme=, ?paper= and ?accent= preview unsaved choices from Settings -> Invoice print
  const { settings, biz } = await loadPrintSettings(business.id, {
    theme: query.get('theme'), paper: query.get('paper'), accent: query.get('accent'),
  })

  // A UPI QR for what is still owed, so the customer can pay from any UPI app
  const balanceDue = money(invoice.total).minus(money(invoice.amountPaid))
  const upiQr =
    id !== 'sample' && biz?.upiId && settings.showBank && invoice.status !== 'CANCELLED' && balanceDue.greaterThan(0)
      ? await QRCode.toDataURL(
          `upi://pay?pa=${encodeURIComponent(biz.upiId)}&pn=${encodeURIComponent(business.name)}&am=${balanceDue.toFixed(2)}&cu=INR&tn=${encodeURIComponent(invoice.number)}`,
          { margin: 1, width: 200 },
        )
      : null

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
        bankName: biz?.bankName,
        bankAccountNo: biz?.bankAccountNo,
        bankIfsc: biz?.bankIfsc,
        upiId: biz?.upiId,
        termsAndConditions: biz?.termsAndConditions,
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
      ewayBillNo={invoice.ewayBillNo}
      upiQr={upiQr}
      copies={copies}
      settings={settings}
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

  const safeNumber = invoice.number.replace(/\//g, '-').replace(/[^A-Za-z0-9\-_]/g, '')
  return new Response(buffer as unknown as BodyInit, {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${safeNumber}.pdf"`,
      'Cache-Control': 'no-store',
    },
  })
}
