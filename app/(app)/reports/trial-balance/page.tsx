import Link from 'next/link'
import Decimal from 'decimal.js'
import { requireOwnerBusiness } from '@/lib/roles'
import { periodTrialBalance } from '@/lib/ledger-reports'
import { formatINR } from '@/lib/gst'
import { todayIST } from '@/lib/dates'
import { presetPeriod } from '@/lib/period-range'
import { reportPeriod } from '@/lib/report-period'
import { PeriodSelector } from '@/components/period-selector'
import { PageHeader, Card, Table, Th, Td, LinkButton } from '@/components/ui'
import { PrintButton } from '@/components/print-button'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Trial balance — Accountant' }

const GROUPS = [
  { group: 'ASSET', title: 'Assets' },
  { group: 'LIABILITY', title: 'Liabilities' },
  { group: 'EQUITY', title: 'Capital' },
  { group: 'INCOME', title: 'Income' },
  { group: 'EXPENSE', title: 'Expenses' },
] as const

/** A debit or credit balance in its own column. */
const dr = (d: Decimal) => (d.greaterThan(0) ? `₹${formatINR(d)}` : '')
const cr = (d: Decimal) => (d.isNegative() ? `₹${formatINR(d.negated())}` : '')

export default async function TrialBalancePage(props: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const sp = await props.searchParams
  const { business } = await requireOwnerBusiness()

  const now = todayIST()
  const { period, today, fromDate: from, toExclusive: to } = await reportPeriod(sp, presetPeriod('this-fy', now))
  const shown = (d: Date) => d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' })
  const qs = new URLSearchParams({ from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) }).toString() // the CSV route takes an exclusive end

  const rows = await periodTrialBalance(business.id, from, to)
  const sum = (pick: (r: (typeof rows)[number]) => Decimal) => rows.reduce((t, r) => t.plus(pick(r)), new Decimal(0))
  const openDr = sum((r) => (r.opening.greaterThan(0) ? r.opening : new Decimal(0)))
  const openCr = sum((r) => (r.opening.isNegative() ? r.opening.negated() : new Decimal(0)))
  const closeDr = sum((r) => (r.closing.greaterThan(0) ? r.closing : new Decimal(0)))
  const closeCr = sum((r) => (r.closing.isNegative() ? r.closing.negated() : new Decimal(0)))
  const totalDr = sum((r) => r.debit), totalCr = sum((r) => r.credit)
  const balanced = closeDr.minus(closeCr).abs().lessThan(0.005) && totalDr.minus(totalCr).abs().lessThan(0.005)

  return (
    <div className="grid max-w-5xl gap-6">
      <PageHeader
        title="Trial balance"
        description={`Every account from ${shown(from)} to ${shown(new Date(to.getTime() - 86_400_000))}. Debits and credits must match.`}
        action={
          <div className="flex gap-2 print:hidden">
            <LinkButton href={`/api/reports/trial-balance?${qs}`} variant="secondary">Download CSV</LinkButton>
            <PrintButton />
          </div>
        }
      />

      <Card className="p-4 print:hidden">
        <PeriodSelector from={period.from} to={period.to} today={today}>
          <LinkButton
            href={`/reports/trial-balance?from=1970-01-01&to=${presetPeriod('this-fy', now).to}`}
            variant="secondary"
            size="sm"
          >
            Since the beginning
          </LinkButton>
        </PeriodSelector>
      </Card>

      {rows.length === 0 ? (
        <Card className="p-4 text-sm text-muted">Nothing is posted in this period.</Card>
      ) : (
        <Card>
          <Table>
            <thead>
              <tr>
                <Th>Account</Th>
                <Th numeric>Opening Dr</Th><Th numeric>Opening Cr</Th>
                <Th numeric>Debits</Th><Th numeric>Credits</Th>
                <Th numeric>Closing Dr</Th><Th numeric>Closing Cr</Th>
              </tr>
            </thead>
            <tbody>
              {GROUPS.map(({ group, title }) => {
                const inGroup = rows.filter((r) => r.group === group)
                if (inGroup.length === 0) return null
                return [
                  <tr key={group}>
                    <Td className="bg-canvas text-xs font-semibold uppercase tracking-wide text-muted" colSpan={7}>{title}</Td>
                  </tr>,
                  ...inGroup.map((r) => (
                    <tr key={r.key} className="hover:bg-canvas">
                      <Td>
                        {r.key === 'RETAINED_EARNINGS' ? r.name : (
                          <Link href={`/reports/ledger?account=${encodeURIComponent(r.key)}`} className="text-brand hover:underline">{r.name}</Link>
                        )}
                      </Td>
                      <Td numeric>{dr(r.opening)}</Td><Td numeric>{cr(r.opening)}</Td>
                      <Td numeric>{r.debit.isZero() ? '' : `₹${formatINR(r.debit)}`}</Td>
                      <Td numeric>{r.credit.isZero() ? '' : `₹${formatINR(r.credit)}`}</Td>
                      <Td numeric>{dr(r.closing)}</Td><Td numeric>{cr(r.closing)}</Td>
                    </tr>
                  )),
                ]
              })}
              <tr className="border-t border-line font-semibold">
                <Td>Total</Td>
                <Td numeric>₹{formatINR(openDr)}</Td><Td numeric>₹{formatINR(openCr)}</Td>
                <Td numeric>₹{formatINR(totalDr)}</Td><Td numeric>₹{formatINR(totalCr)}</Td>
                <Td numeric>₹{formatINR(closeDr)}</Td><Td numeric>₹{formatINR(closeCr)}</Td>
              </tr>
            </tbody>
          </Table>
          <p className={`px-4 py-3 text-sm font-medium ${balanced ? 'text-positive' : 'text-danger'}`} role="status">
            {balanced ? '✓ Debits equal credits.' : 'Debits and credits do not match: something is wrong in the books.'}
          </p>
          <p className="px-4 pb-3 text-xs text-muted">
            Income and expense accounts start every period at zero. What they earned in earlier years is carried forward as &quot;Profit of earlier years&quot;.
          </p>
        </Card>
      )}
    </div>
  )
}
