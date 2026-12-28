import { requireOwnerBusiness } from '@/lib/roles'
import { cashFlow } from '@/lib/ledger-reports'
import { formatINR, formatRupees } from '@/lib/gst'
import { todayIST } from '@/lib/dates'
import { presetPeriod } from '@/lib/period-range'
import { reportPeriod } from '@/lib/report-period'
import { cashFlowTrend } from '@/lib/report-trends'
import { PeriodSelector } from '@/components/period-selector'
import { BarsChart } from '@/components/charts'
import { PageHeader, Card, CardHeader, Table, Td } from '@/components/ui'
import type { CashFlowLine } from '@/lib/ledger-reports'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Cash flow — Accountant' }

function Section({ title, lines }: { title: string; lines: CashFlowLine[] }) {
  if (lines.length === 0) return null
  const total = lines.reduce((t, l) => t.plus(l.amount), lines[0].amount.minus(lines[0].amount))
  return (
    <Card>
      <CardHeader title={title} />
      <Table>
        <tbody>
          {lines.map((l) => (
            <tr key={l.label} className="hover:bg-canvas">
              <Td>{l.label}</Td>
              <Td numeric className={l.amount.isNegative() ? '' : 'text-positive'}>{l.amount.isNegative() ? '−' : '+'}₹{formatINR(l.amount.abs())}</Td>
            </tr>
          ))}
          <tr className="border-t border-line font-semibold">
            <Td>Net from {title.toLowerCase()}</Td>
            <Td numeric>{total.isNegative() ? '−' : ''}₹{formatINR(total.abs())}</Td>
          </tr>
        </tbody>
      </Table>
    </Card>
  )
}

export default async function CashFlowPage(props: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const sp = await props.searchParams
  const { business } = await requireOwnerBusiness()

  const now = todayIST()
  const { period, today, fromDate: from, toExclusive: to } = await reportPeriod(sp, presetPeriod('this-fy', now))

  const [cf, trend] = await Promise.all([cashFlow(business.id, from, to), cashFlowTrend(business.id, period)])
  const shown = (d: Date) => d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' })

  return (
    <div className="grid max-w-2xl gap-6">
      <PageHeader title="Cash flow" description={`Where your cash and bank money came from and went, ${shown(from)} to ${shown(new Date(to.getTime() - 86_400_000))}.`} />

      <Card className="p-4">
        <PeriodSelector from={period.from} to={period.to} today={today} />
      </Card>

      {trend.length > 1 && (
        <Card className="p-4">
          <p className="mb-2 text-sm font-medium">Net cash change by month</p>
          <BarsChart
            rows={trend}
            series={[{ key: 'net', name: 'Net change', color: 'var(--color-brand)' }]}
            summary="Net change in cash and bank money for each month of the period."
            height={200}
          />
        </Card>
      )}

      <Card className="p-4">
        <div className="flex justify-between text-sm"><span className="text-muted">Cash and bank at the start</span><span className="money font-medium">{formatRupees(cf.opening)}</span></div>
      </Card>
      <Section title="Day-to-day business" lines={cf.operating} />
      <Section title="Buying assets" lines={cf.investing} />
      <Section title="Loans and the owner" lines={cf.financing} />
      <Card className="p-4">
        <div className="grid gap-2 text-sm">
          <div className="flex justify-between"><span className="text-muted">Net change</span><span className="money font-medium">{cf.netChange.isNegative() ? '−' : '+'}₹{formatINR(cf.netChange.abs())}</span></div>
          <div className="flex justify-between font-semibold"><span>Cash and bank at the end</span><span className="money">{formatRupees(cf.closing)}</span></div>
        </div>
        <p className="mt-2 text-xs text-muted">Cheques count once they clear. Moves between your own accounts are left out.</p>
      </Card>
    </div>
  )
}
