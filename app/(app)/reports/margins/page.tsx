import Link from 'next/link'
import { requireOwnerBusiness } from '@/lib/roles'
import { salesMargins } from '@/lib/margins'
import { formatINR } from '@/lib/gst'
import { indianFYStart, indianFYEnd } from '@/lib/reports'
import { todayIST } from '@/lib/dates'
import { PageHeader, Card, Table, Th, Td, Input, Button, Field, EmptyState } from '@/components/ui'
import Decimal from 'decimal.js'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Sales and profit — Accountant' }
const DATE = /^\d{4}-\d{2}-\d{2}$/

export default async function MarginsPage(props: { searchParams: Promise<{ from?: string; to?: string; by?: string }> }) {
  const sp = await props.searchParams
  const { business } = await requireOwnerBusiness()

  const today = todayIST()
  const from = sp.from && DATE.test(sp.from) ? new Date(sp.from + 'T00:00:00Z') : indianFYStart(today)
  const toInclusive = sp.to && DATE.test(sp.to) ? new Date(sp.to + 'T00:00:00Z') : new Date(indianFYEnd(today).getTime() - 86_400_000)
  const by = sp.by === 'customer' ? 'customer' : sp.by === 'category' ? 'category' : 'item'

  const rows = await salesMargins(business.id, from, new Date(toInclusive.getTime() + 86_400_000), by)
  const sum = (pick: (r: (typeof rows)[number]) => Decimal) => rows.reduce((s, r) => s.plus(pick(r)), new Decimal(0))
  const base = `from=${from.toISOString().slice(0, 10)}&to=${toInclusive.toISOString().slice(0, 10)}`

  return (
    <div className="grid max-w-4xl gap-6">
      <PageHeader title="Sales and profit" description="What you sold, what it cost you, and what you made on it." />

      <Card className="p-4">
        <form className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="by" value={by} />
          <Field label="From" htmlFor="from"><Input id="from" name="from" type="date" defaultValue={from.toISOString().slice(0, 10)} /></Field>
          <Field label="To" htmlFor="to"><Input id="to" name="to" type="date" defaultValue={toInclusive.toISOString().slice(0, 10)} /></Field>
          <Button type="submit">Show</Button>
        </form>
      </Card>

      <div className="flex gap-4 text-sm">
        <Link href={`/reports/margins?by=item&${base}`} className={by === 'item' ? 'font-medium' : 'text-brand hover:underline'}>By item</Link>
        <Link href={`/reports/margins?by=category&${base}`} className={by === 'category' ? 'font-medium' : 'text-brand hover:underline'}>By category</Link>
        <Link href={`/reports/margins?by=customer&${base}`} className={by === 'customer' ? 'font-medium' : 'text-brand hover:underline'}>By customer</Link>
      </div>

      <Card>
        {rows.length === 0 ? (
          <EmptyState title="No sales in this period" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{by === 'item' ? 'Item' : by === 'category' ? 'Category' : 'Customer'}</Th>
                <Th numeric>Quantity</Th>
                <Th numeric>Sales</Th>
                <Th numeric>Cost</Th>
                <Th numeric>Profit</Th>
                <Th numeric>Margin</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className="hover:bg-canvas">
                  <Td>{r.name}</Td>
                  <Td numeric>{r.qty.toString()}</Td>
                  <Td numeric>₹{formatINR(r.revenue)}</Td>
                  <Td numeric>₹{formatINR(r.cost)}</Td>
                  <Td numeric className={r.profit.isNegative() ? 'font-medium text-danger' : 'font-medium text-positive'}>
                    {r.profit.isNegative() ? '−' : ''}₹{formatINR(r.profit.abs())}
                  </Td>
                  <Td numeric>{r.marginPct == null ? '—' : `${r.marginPct.toFixed(1)}%`}</Td>
                </tr>
              ))}
              <tr className="border-t border-line font-semibold">
                <Td>Total</Td>
                <Td numeric />
                <Td numeric>₹{formatINR(sum((r) => r.revenue))}</Td>
                <Td numeric>₹{formatINR(sum((r) => r.cost))}</Td>
                <Td numeric>₹{formatINR(sum((r) => r.profit))}</Td>
                <Td numeric />
              </tr>
            </tbody>
          </Table>
        )}
      </Card>
      <p className="text-xs text-muted">
        Sales are the taxable value, without GST, less credit notes. Cost is what your stock records say the goods cost when
        sold. Lines typed without choosing an item have no stock record, so they show no cost.
      </p>
    </div>
  )
}
