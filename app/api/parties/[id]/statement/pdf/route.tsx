export const runtime = 'nodejs'

import React from 'react'
import { renderToBuffer } from '@react-pdf/renderer'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { partyStatement, supplierStatement } from '@/lib/balances'
import { formatINR } from '@/lib/gst'
import { todayIST } from '@/lib/dates'
import { StatementPdf, type StatementPdfRow } from '@/components/statement-pdf'

/** GET /api/parties/:id/statement/pdf[?as=supplier] — a customer's or supplier's statement of account. */
export async function GET(req: Request, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params
  const { business } = await requireBusiness()

  const party = await prisma.party.findFirst({ where: { id, businessId: business.id } })
  if (!party) return new Response('Not found', { status: 404 })

  // A party that is both customer and supplier: ?as=supplier picks the supplier side
  const asSupplier = party.type === 'SUPPLIER' || (party.type === 'BOTH' && new URL(req.url).searchParams.get('as') === 'supplier')
  const fmtDate = (d: Date) => d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' })
  const amt = (d: { isZero(): boolean; toString(): string }) => (d.isZero() ? '' : formatINR(d as never))
  const balance = (d: { isNegative(): boolean; abs(): { toString(): string } }) => `${d.isNegative() ? '-' : ''}${formatINR(d.abs() as never)}`

  let rows: StatementPdfRow[]
  let opening: string
  let closing: string
  let inFavour: boolean

  if (asSupplier) {
    const st = await supplierStatement(business.id, id)
    const label = { PURCHASE: 'Bill', PAYMENT: 'Payment', DEBIT_NOTE: 'Purchase return' } as const
    rows = st.rows.map((r) => ({
      date: fmtDate(r.date),
      particulars: `${label[r.kind]}${r.ref ? ` ${r.ref}` : ''}${r.mode ? ` (${r.mode.toLowerCase()})` : ''}`,
      charged: amt(r.debit),
      paid: amt(r.credit),
      balance: balance(r.balance),
    }))
    opening = balance(st.opening)
    closing = formatINR(st.closing.abs())
    inFavour = st.closing.isNegative()
  } else {
    const st = await partyStatement(business.id, id)
    const label = { INVOICE: 'Invoice', PAYMENT: 'Payment received', CREDIT_NOTE: 'Sales return' } as const
    rows = st.rows.map((r) => ({
      date: fmtDate(r.date),
      particulars: `${label[r.kind]}${r.ref ? ` ${r.ref}` : ''}${r.mode ? ` (${r.mode.toLowerCase()})` : ''}`,
      charged: amt(r.debit),
      paid: amt(r.credit),
      balance: balance(r.balance),
    }))
    opening = balance(st.opening)
    closing = formatINR(st.closing.abs())
    inFavour = st.closing.isNegative()
  }

  const buffer = await renderToBuffer(
    <StatementPdf
      business={{ name: business.name, address: business.address, phone: business.phone, gstin: business.gstin }}
      partyName={party.name}
      partyDetail={[party.billingAddress, party.phone && `Phone: ${party.phone}`, party.gstin && `GSTIN: ${party.gstin}`].filter(Boolean).join(' · ') || null}
      perspective={asSupplier ? 'supplier' : 'customer'}
      chargedLabel={asSupplier ? 'Billed' : 'Charged'}
      paidLabel={asSupplier ? 'Paid' : 'Received'}
      asOf={fmtDate(todayIST())}
      opening={opening}
      rows={rows}
      closing={closing}
      closingInFavour={inFavour}
    />,
  )

  const safe = party.name.replace(/[^A-Za-z0-9\-_ ]/g, '').trim().replace(/\s+/g, '-') || 'statement'
  return new Response(buffer as unknown as BodyInit, {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="statement-${safe}.pdf"`,
      'Cache-Control': 'no-store',
    },
  })
}
