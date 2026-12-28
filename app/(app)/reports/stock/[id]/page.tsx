import Link from 'next/link'
import { notFound } from 'next/navigation'
import { requireOwnerBusiness } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { formatINR, formatRupees } from '@/lib/gst'
import { istMonthRange } from '@/lib/dates'
import { PageHeader, Card, Table, Th, Td, Input, Button, Field } from '@/components/ui'
import Decimal from 'decimal.js'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Stock movement — Accountant' }

const DATE = /^\d{4}-\d{2}-\d{2}$/
const REASON: Record<string, string> = {
  OPENING: 'Opening stock', SALE: 'Sale', PURCHASE: 'Purchase', SALES_RETURN: 'Sales return',
  PURCHASE_RETURN: 'Purchase return', ADJUSTMENT: 'Stock correction',
}
const dec = (v: { toString(): string }) => new Decimal(v.toString())

export default async function StockMovementPage(props: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ from?: string; to?: string }>
}) {
  const { id } = await props.params
  const sp = await props.searchParams
  const { business } = await requireOwnerBusiness()

  const item = await prisma.item.findFirst({ where: { id, businessId: business.id } })
  if (!item) notFound()

  const month = istMonthRange()
  const from = sp.from && DATE.test(sp.from) ? new Date(sp.from + 'T00:00:00Z') : month.start
  const toInclusive = sp.to && DATE.test(sp.to) ? new Date(sp.to + 'T00:00:00Z') : new Date(month.end.getTime() - 86_400_000)
  const to = new Date(toInclusive.getTime() + 86_400_000)

  const [before, rows] = await Promise.all([
    prisma.stockLedger.aggregate({ where: { businessId: business.id, itemId: id, date: { lt: from } }, _sum: { qtyDelta: true, valueDelta: true } }),
    prisma.stockLedger.findMany({ where: { businessId: business.id, itemId: id, date: { gte: from, lt: to } }, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] }),
  ])

  let qty = dec(before._sum.qtyDelta ?? 0)
  let value = dec(before._sum.valueDelta ?? 0)
  const openingQty = qty, openingValue = value
  const shown = rows.map((r) => {
    qty = qty.plus(dec(r.qtyDelta))
    value = value.plus(dec(r.valueDelta))
    return { ...r, qty, value }
  })
  const fmt = (d: Date) => d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' })
  const signed = (d: Decimal) => `${d.isNegative() ? '−' : '+'}${d.abs().toString()}`

  return (
    <div className="grid max-w-4xl gap-6">
      <PageHeader
        title={item.name}
        description="Every stock movement, with its quantity and value."
        action={<Link href="/reports/stock" className="text-sm text-brand hover:underline">All stock</Link>}
      />
      <Card className="p-4">
        <form className="flex flex-wrap items-end gap-3">
          <Field label="From" htmlFor="from"><Input id="from" name="from" type="date" defaultValue={from.toISOString().slice(0, 10)} /></Field>
          <Field label="To" htmlFor="to"><Input id="to" name="to" type="date" defaultValue={toInclusive.toISOString().slice(0, 10)} /></Field>
          <Button type="submit">Show</Button>
        </form>
      </Card>
      <Card>
        <Table>
          <thead>
            <tr>
              <Th>Date</Th>
              <Th>What happened</Th>
              <Th numeric>Quantity</Th>
              <Th numeric>Value</Th>
              <Th numeric>Stock after</Th>
              <Th numeric>Worth after</Th>
            </tr>
          </thead>
          <tbody>
            <tr className="bg-canvas">
              <Td>{fmt(from)}</Td>
              <Td className="font-medium">Opening</Td>
              <Td numeric /><Td numeric />
              <Td numeric className="font-medium">{openingQty.toString()} {item.unit}</Td>
              <Td numeric className="font-medium">{formatRupees(openingValue)}</Td>
            </tr>
            {shown.map((r) => (
              <tr key={r.id} className="hover:bg-canvas">
                <Td className="whitespace-nowrap">{fmt(r.date)}</Td>
                <Td>{REASON[r.reason] ?? r.reason}{r.refType?.endsWith('_CANCELLED') ? ' (cancelled)' : r.refType?.endsWith('_EDITED') ? ' (edited)' : ''}</Td>
                <Td numeric className={dec(r.qtyDelta).isNegative() ? '' : 'text-positive'}>{signed(dec(r.qtyDelta))}</Td>
                <Td numeric className="text-muted">{dec(r.valueDelta).isNegative() ? '−' : ''}₹{formatINR(dec(r.valueDelta).abs())}</Td>
                <Td numeric>{r.qty.toString()}</Td>
                <Td numeric>{formatRupees(r.value)}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
    </div>
  )
}
