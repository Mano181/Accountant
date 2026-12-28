import Link from 'next/link'
import { Download } from 'lucide-react'
import { requireOwnerBusiness } from '@/lib/roles'
import { todayIST } from '@/lib/dates'
import { presetPeriod } from '@/lib/period-range'
import { reportMonth } from '@/lib/report-period'
import { PageHeader, Card, Input, Button } from '@/components/ui'
import { PeriodSelector } from '@/components/period-selector'
import { ReportsCatalogue } from '@/components/reports-catalogue'
import { REPORT_GROUPS } from '@/components/nav-config'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Reports — Accountant' }

export default async function ReportsPage(props: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const sp = await props.searchParams
  await requireOwnerBusiness()
  // Month-end by default: last period picked on any report, else this month
  const { period, month, exact, today } = await reportMonth(sp, presetPeriod('this-month', todayIST()))
  const range = `from=${period.from}&to=${period.to}`

  const monthName = new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

  const bundle = [
    { label: 'GSTR-1 (Excel)', href: `/api/reports/gstr1?month=${month}&format=xlsx`, note: `for ${monthName}`, download: true },
    { label: 'GSTR-3B', href: `/reports/gstr3b?${range}`, note: `for ${monthName}` },
    { label: 'Profit & loss', href: `/reports/pl?${range}`, note: `${day(period.from)} to ${day(period.to)}` },
    { label: 'Balance sheet', href: `/reports/balance-sheet?${range}`, note: `as of ${day(period.to)}` },
  ]

  return (
    <div className="grid gap-6">
      <PageHeader title="Reports" description="Every report in one place." />

      <Card className="p-4">
        <p className="mb-3 text-sm font-semibold">Month-end / CA bundle</p>
        <PeriodSelector from={period.from} to={period.to} today={today} />
        {!exact && (
          <p role="status" className="mt-3 rounded-md bg-warning-tint px-3 py-2 text-sm text-warning">
            GSTR-1 and GSTR-3B are monthly, so they use {monthName}, the month of the From date.
          </p>
        )}
        <ul className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {bundle.map((b) => (
            <li key={b.label}>
              <Link
                href={b.href}
                prefetch={false}
                className="flex items-center justify-between gap-2 rounded-md border border-line px-3 py-2 text-sm hover:border-brand focus-visible:outline-2 focus-visible:outline-brand"
              >
                <span>
                  <span className="block font-medium">{b.label}</span>
                  {b.note && <span className="block text-xs text-muted">{b.note}</span>}
                </span>
                {b.download && <Download className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />}
              </Link>
            </li>
          ))}
        </ul>
      </Card>

      <ReportsCatalogue groups={REPORT_GROUPS} />

      <Card className="p-4">
        <p className="mb-2 text-sm font-medium">
          Download GSTR-1 CSV for a month (non-GST bills are left out of the file)
        </p>
        <form action="/api/reports/gstr1" method="GET" className="flex flex-wrap items-end gap-3">
          <Input type="month" name="month" aria-label="Month" required defaultValue={month} className="w-44" />
          <Button type="submit" variant="secondary" size="sm">
            Download CSV
          </Button>
        </form>
      </Card>
    </div>
  )
}
