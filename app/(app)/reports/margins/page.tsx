import Link from 'next/link'
import { requireOwnerBusiness } from '@/lib/roles'
import { salesMargins } from '@/lib/margins'
import { formatINR, formatRupees } from '@/lib/gst'
import { todayIST } from '@/lib/dates'
import { presetPeriod } from '@/lib/period-range'
import { reportPeriod } from '@/lib/report-period'
import { marginsTrend } from '@/lib/report-trends'
import { PeriodSelector } from '@/components/period-selector'
import { BarsChart } from '@/components/charts'
import { PageHeader, Card, Table, Th, Td, EmptyState, LinkButton } from '@/components/ui'
import Decimal from 'decimal.js'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Sales and profit — Accountant' }

export default async function MarginsPage(props: { searchParams: Promise<{ from?: string; to?: string; by?: string; all?: string }> }) {
  const sp = await props.searchParams
  const { business } = await requireOwnerBusiness()

  const { period, today, fromDate: from, toExclusive } = await reportPeriod(sp, presetPeriod('this-fy', todayIST()))
  const by = sp.by === 'customer' ? 'customer' : sp.by === 'category' ? 'category' : 'item'

  const [rows, trend] = await Promise.all([
    salesMargins(business.id, from, toExclusive, by),
    marginsTrend(business.id, period),
  ])
  const sum = (pick: (r: (typeof rows)[number]) => Decimal) => rows.reduce((s, r) => s.plus(pick(r)), new Decimal(0))
  // A year of sales can be over a thousand items: show the best sellers first, the rest on request
  const shown = sp.all === '1' ? rows : rows.slice(0, 100)
  const base = `from=${period.from}&to=${period.to}`

  return (
    <div className="grid max-w-4xl gap-6">
      <PageHeader title="Sales and profit" description="What you sold, what it cost you, and what you made on it." />

      <Card className="p-4">
        <PeriodSelector from={period.from} to={period.to} today={today} />
      </Card>

      {trend.length > 1 && (
        <Card className="p-4">
          <p className="mb-2 text-sm font-medium">Month by month</p>
          <BarsChart
            rows={trend}
            series={[
              { key: 'sales', name: 'Sales (ex-GST)', color: 'var(--color-brand)' },
              { key: 'profit', name: 'Profit', color: 'var(--color-positive)' },
            ]}
            summary="Sales and profit for each month of the period."
            height={200}
          />
        </Card>
      )}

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
              {shown.map((r) => (
                <tr key={r.key} className="hover:bg-canvas">
                  <Td>{r.name}</Td>
                  <Td numeric>{r.qty.toString()}</Td>
                  <Td numeric>{formatRupees(r.revenue)}</Td>
                  <Td numeric>{formatRupees(r.cost)}</Td>
                  <Td numeric className={r.profit.isNegative() ? 'font-medium text-danger' : 'font-medium text-positive'}>
                    {r.profit.isNegative() ? '−' : ''}₹{formatINR(r.profit.abs())}
                  </Td>
                  <Td numeric>{r.marginPct == null ? '—' : `${r.marginPct.toFixed(1)}%`}</Td>
                </tr>
              ))}
              <tr className="border-t border-line font-semibold">
                <Td>Total</Td>
                <Td numeric />
                <Td numeric>{formatRupees(sum((r) => r.revenue))}</Td>
                <Td numeric>{formatRupees(sum((r) => r.cost))}</Td>
                <Td numeric>{formatRupees(sum((r) => r.profit))}</Td>
                <Td numeric />
              </tr>
            </tbody>
          </Table>
        )}
        {shown.length < rows.length && (
          <div className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
            <span className="text-muted">Showing the top {shown.length} of {rows.length}. The total covers all of them.</span>
            <LinkButton href={`/reports/margins?by=${by}&${base}&all=1`} variant="secondary" size="sm">Show all</LinkButton>
          </div>
        )}
      </Card>
      <p className="text-xs text-muted">
        Sales are the taxable value, without GST, less credit notes. Cost is what your stock records say the goods cost when
        sold. Lines typed without choosing an item have no stock record, so they show no cost.
      </p>
    </div>
  )
}
