import { requireOwnerBusiness } from '@/lib/roles'
import { B2CL_THRESHOLD, SECTION_KEYS, gstr1Return } from '@/lib/gstr1-return'
import { todayIST } from '@/lib/dates'
import { presetPeriod } from '@/lib/period-range'
import { reportMonth } from '@/lib/report-period'
import { PeriodSelector } from '@/components/period-selector'
import { formatINR } from '@/lib/gst'
import { PageHeader, Card, CardHeader, Table, Th, Td, LinkButton, EmptyState } from '@/components/ui'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'GSTR-1 — Accountant' }

export default async function Gstr1Page(props: { searchParams: Promise<{ from?: string; to?: string; month?: string }> }) {
  const sp = await props.searchParams
  const { business } = await requireOwnerBusiness()

  const { period, month, exact, today } = await reportMonth(sp, presetPeriod('this-month', todayIST()))

  const ret = await gstr1Return(business.id, month)
  const [y, m] = month.split('-').map(Number)
  const monthLabel = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  const empty = ret.summary.every((s) => s.count === 0)

  return (
    <div className="grid max-w-4xl gap-6">
      <PageHeader
        title="GSTR-1"
        description={`Sales return for your CA · ${monthLabel}`}
        action={
          <LinkButton href={`/api/reports/gstr1?month=${month}&format=xlsx`} prefetch={false}>
            Download Excel
          </LinkButton>
        }
      />

      <Card className="p-4">
        <PeriodSelector from={period.from} to={period.to} today={today} />
        {!exact && (
          <p role="status" className="mt-3 rounded-md bg-warning-tint px-3 py-2 text-sm text-warning">
            GSTR-1 is filed one month at a time, so this shows {monthLabel}, the month of the From date.
          </p>
        )}
      </Card>

      <Card>
        <CardHeader
          title="What goes in the return"
          description="One sheet per table, in the column layout of the GST offline tool. Cancelled invoices are left out, but counted in documents issued."
        />
        {empty ? (
          <EmptyState title="Nothing to report" description="There are no GST invoices or credit notes in this month." />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Table</Th>
                <Th numeric>Rows</Th>
                <Th numeric>Taxable value</Th>
                <Th numeric>Tax</Th>
                <Th><span className="sr-only">Download</span></Th>
              </tr>
            </thead>
            <tbody>
              {ret.summary.map((s) => (
                <tr key={s.section} className="hover:bg-canvas">
                  <Td>{s.label}</Td>
                  <Td numeric>{s.count}</Td>
                  <Td numeric>{s.taxable ? `₹${formatINR(s.taxable)}` : '—'}</Td>
                  <Td numeric>{s.tax ? `₹${formatINR(s.tax)}` : '—'}</Td>
                  <Td>
                    {SECTION_KEYS.includes(s.section as never) && s.count > 0 && (
                      <a
                        href={`/api/reports/gstr1?month=${month}&format=csv&section=${s.section}`}
                        className="text-sm text-brand hover:underline"
                      >
                        CSV
                      </a>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <p className="text-xs text-muted">
        Unregistered inter-state invoices above ₹{formatINR(B2CL_THRESHOLD)} are listed one by one (B2CL); smaller ones are
        added up by state and rate (B2CS). That limit was changed by the GST Council, so confirm the current value with your CA before filing.
        Have your CA check one month of this export before you rely on it.
      </p>
    </div>
  )
}
