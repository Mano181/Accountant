export const runtime = 'nodejs'

import { renderToBuffer } from '@react-pdf/renderer'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { InvoicePdf } from '@/components/invoice-pdf'
import React from 'react'
import QRCode from 'qrcode'
import { money } from '@/lib/gst'

const COPY_LABELS = {
  original: 'ORIGINAL FOR RECIPIENT',
  duplicate: 'DUPLICATE FOR TRANSPORTER',
  triplicate: 'TRIPLICATE FOR SUPPLIER',
} as const

/** A logo is only embedded when it is a PNG/JPEG data URI or an https URL. */
function safeLogo(src: string | null | undefined): string | null {
  if (!src) return null
  return /^data:image\/(png|jpe?g);base64,/.test(src) || /^https:\/\//.test(src) ? src : null
}

export async function GET(
  req: Request,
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

  // ?copy=original (default) | duplicate | triplicate | all
  const copyParam = new URL(req.url).searchParams.get('copy') ?? 'original'
  const copies =
    copyParam === 'all'
      ? Object.values(COPY_LABELS)
      : [COPY_LABELS[copyParam as keyof typeof COPY_LABELS] ?? COPY_LABELS.original]

  const biz = await prisma.business.findUnique({
    where: { id: business.id },
    select: { bankName: true, bankAccountNo: true, bankIfsc: true, upiId: true, termsAndConditions: true, logoUrl: true },
  })

  // A UPI QR for what is still owed, so the customer can pay from any UPI app
  const balanceDue = money(invoice.total).minus(money(invoice.amountPaid))
  const upiQr =
    biz?.upiId && invoice.status !== 'CANCELLED' && balanceDue.greaterThan(0)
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
        logoSrc: safeLogo(biz?.logoUrl),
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
