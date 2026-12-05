import Link from 'next/link'
import { requireOwnerBusiness } from '@/lib/roles'
import { PageHeader, Card, Input, Button } from '@/components/ui'
import { REPORT_GROUPS } from '@/components/nav-config'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Reports — Accountant' }

export default async function ReportsPage() {
  await requireOwnerBusiness()
  const currentMonth = new Date().toISOString().slice(0, 7)

  return (
    <div className="grid gap-6">
      <PageHeader title="Reports" description="Every report in one place." />
      {REPORT_GROUPS.map((group) => (
        <section key={group.label} aria-labelledby={`rg-${group.label}`}>
          <h2 id={`rg-${group.label}`} className="mb-2 text-sm font-semibold text-muted">
            {group.label}
          </h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {group.items.map((r) => (
              <Link
                key={r.href}
                href={r.href}
                className="rounded-lg focus-visible:outline-2 focus-visible:outline-brand"
              >
                <Card className="h-full p-4 transition-colors hover:border-brand">
                  <p className="text-sm font-semibold">{r.label}</p>
                  <p className="mt-0.5 text-xs text-muted">{r.description}</p>
                </Card>
              </Link>
            ))}
          </div>
          {group.label === 'GST' && (
            <Card className="mt-3 p-4">
              <p className="mb-2 text-sm font-medium">
                Download GSTR-1 for a month (non-GST bills are left out of the file)
              </p>
              <form action="/api/reports/gstr1" method="GET" className="flex flex-wrap items-end gap-3">
                <Input type="month" name="month" aria-label="Month" required defaultValue={currentMonth} className="w-44" />
                <Button type="submit" variant="secondary" size="sm">
                  Download CSV
                </Button>
              </form>
            </Card>
          )}
        </section>
      ))}
    </div>
  )
}
