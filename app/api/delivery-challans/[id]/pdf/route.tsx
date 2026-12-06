export const runtime = 'nodejs'

import React from 'react'
import { renderToBuffer } from '@react-pdf/renderer'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { ChallanPdf } from '@/components/invoice-pdf'
import { loadPrintSettings } from '@/lib/invoice-print'

/** GET /api/delivery-challans/:id/pdf: the challan in the business's invoice print style (no rates). */
export async function GET(_req: Request, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params
  const { business } = await requireBusiness()

  const challan = await prisma.deliveryChallan.findFirst({
    where: { id, businessId: business.id },
    include: { party: true, lines: { orderBy: { id: 'asc' } } },
  })
  if (!challan) return new Response('Not found', { status: 404 })

  const { settings, biz } = await loadPrintSettings(business.id)
  const buffer = await renderToBuffer(
    <ChallanPdf
      settings={settings}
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
      }}
      party={{
        name: challan.party.name,
        billingAddress: challan.party.billingAddress,
        phone: challan.party.phone,
        gstin: challan.party.gstin,
        stateCode: challan.party.stateCode,
      }}
      number={challan.number}
      date={challan.date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
      vehicleNo={challan.vehicleNo}
      transport={challan.transport}
      notes={challan.notes}
      lines={challan.lines.map((l) => ({ description: l.description, hsnCode: l.hsnCode, qty: String(l.qty), unit: l.unit }))}
    />,
  )

  const safeNumber = challan.number.replace(/\//g, '-').replace(/[^A-Za-z0-9\-_]/g, '')
  return new Response(buffer as unknown as BodyInit, {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${safeNumber}.pdf"`,
      'Cache-Control': 'no-store',
    },
  })
}
