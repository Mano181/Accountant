export const runtime = 'nodejs'

import React from 'react'
import { renderToBuffer } from '@react-pdf/renderer'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { InvoicePdf } from '@/components/invoice-pdf'
import { loadPrintSettings } from '@/lib/invoice-print'

/** GET /api/estimates/:id/pdf: the estimate in the business's invoice print style. */
export async function GET(_req: Request, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params
  const { business } = await requireBusiness()

  const estimate = await prisma.estimate.findFirst({
    where: { id, businessId: business.id },
    include: { party: true, lines: { orderBy: { id: 'asc' } } },
  })
  if (!estimate) return new Response('Not found', { status: 404 })

  const { settings, biz } = await loadPrintSettings(business.id)
  const fmtDate = (d: Date) => d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })

  const buffer = await renderToBuffer(
    <InvoicePdf
      kind={estimate.kind === 'PROFORMA' ? 'PROFORMA' : 'ESTIMATE'}
      dueLabel="Valid until"
      settings={settings}
      copies={['']}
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
        name: estimate.party.name,
        billingAddress: estimate.party.billingAddress,
        phone: estimate.party.phone,
        gstin: estimate.party.gstin,
        stateCode: estimate.party.stateCode,
      }}
      number={estimate.number}
      isGst={estimate.isGst}
      date={fmtDate(estimate.date)}
      dueDate={estimate.validUntil ? fmtDate(estimate.validUntil) : null}
      placeOfSupplyState={estimate.party.stateCode ?? business.stateCode}
      isInterState={estimate.isInterState}
      subTotal={String(estimate.subTotal)}
      discountAmt={String(estimate.discountAmt)}
      cgstAmt={String(estimate.cgstAmt)}
      sgstAmt={String(estimate.sgstAmt)}
      igstAmt={String(estimate.igstAmt)}
      roundOff={String(estimate.roundOff)}
      total={String(estimate.total)}
      amountPaid="0"
      notes={estimate.notes}
      lines={estimate.lines.map((l) => ({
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

  const safeNumber = estimate.number.replace(/\//g, '-').replace(/[^A-Za-z0-9\-_]/g, '')
  return new Response(buffer as unknown as BodyInit, {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${safeNumber}.pdf"`,
      'Cache-Control': 'no-store',
    },
  })
}
