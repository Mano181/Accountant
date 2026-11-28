import { NextRequest, NextResponse } from 'next/server'
import { requireOwnerBusiness } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { generateEInvoice } from '@/lib/einvoice'

export async function GET(
  _req: NextRequest,
  props: { params: Promise<{ id: string }> },
) {
  const { id } = await props.params
  const { business } = await requireOwnerBusiness()

  const invoice = await prisma.invoice.findFirst({
    where: { id, businessId: business.id },
    include: {
      party: true,
      lines: { orderBy: { id: 'asc' } },
    },
  })

  if (!invoice) {
    return NextResponse.json({ error: 'Invoice not found' }, { status: 404 })
  }

  if (!invoice.isGst) {
    return NextResponse.json(
      { error: 'E-invoice is only applicable to GST invoices.' },
      { status: 400 },
    )
  }

  const { json, warnings } = generateEInvoice(
    {
      name: business.name,
      gstin: business.gstin ?? null,
      stateCode: business.stateCode,
      address: business.address ?? null,
      phone: business.phone ?? null,
      email: business.email ?? null,
    },
    {
      name: invoice.party?.name ?? 'Walk-in Customer',
      gstin: invoice.party?.gstin ?? null,
      stateCode: invoice.party?.stateCode ?? null,
      billingAddress: invoice.party?.billingAddress ?? null,
      phone: invoice.party?.phone ?? null,
      email: invoice.party?.email ?? null,
    },
    {
      number: invoice.number,
      date: invoice.date,
      isInterState: invoice.isInterState,
      placeOfSupplyState: invoice.placeOfSupplyState,
      subTotal: invoice.subTotal,
      discountAmt: invoice.discountAmt,
      cgstAmt: invoice.cgstAmt,
      sgstAmt: invoice.sgstAmt,
      igstAmt: invoice.igstAmt,
      roundOff: invoice.roundOff,
      total: invoice.total,
      lines: invoice.lines.map((l) => ({
        description: l.description,
        hsnCode: l.hsnCode ?? null,
        qty: l.qty,
        unit: l.unit,
        rate: l.rate,
        discountPct: l.discountPct,
        taxableValue: l.taxableValue,
        gstRatePct: l.gstRatePct,
        cgstAmt: l.cgstAmt,
        sgstAmt: l.sgstAmt,
        igstAmt: l.igstAmt,
        lineTotal: l.lineTotal,
      })),
    },
  )

  const payload = warnings.length > 0 ? { ...json, _warnings: warnings } : json
  const filename = `${invoice.number.replace(/[^a-zA-Z0-9-_]/g, '_')}_einvoice.json`

  return new NextResponse(JSON.stringify(payload, null, 2), {
    headers: {
      'Content-Type': 'application/json',
      'Content-Disposition': `attachment; filename="${filename}"`,
    },
  })
}
