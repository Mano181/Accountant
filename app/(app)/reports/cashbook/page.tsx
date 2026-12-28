import { requireOwnerBusiness } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { accountLedger } from '@/lib/accounts'
import { formatRupees } from '@/lib/gst'
import { todayIST } from '@/lib/dates'
import { presetPeriod } from '@/lib/period-range'
import { reportPeriod } from '@/lib/report-period'
import { PeriodSelector } from '@/components/period-selector'
import { PageHeader, Card, Table, Th, Td, Select, Button, Field, EmptyState } from '@/components/ui'
import Decimal from 'decimal.js'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Cash book — Accountant' }

export default async function CashBookPage(props: { searchParams: Promise<{ account?: string; from?: string; to?: string }> }) {
  const sp = await props.searchParams
  const { business } = await requireOwnerBusiness()

  const accounts = await prisma.moneyAccount.findMany({ where: { businessId: business.id }, orderBy: [{ type: 'asc' }, { createdAt: 'asc' }] })
  const accountId = accounts.find((a) => a.id === sp.account)?.id ?? accounts[0]?.id

  const { period, today, fromDate: from, toExclusive: to } = await reportPeriod(sp, presetPeriod('this-month', todayIST()))

  const ledger = accountId ? await accountLedger(business.id, accountId, from, to) : null

  let running = ledger?.opening ?? new Decimal(0)
  const rows = (ledger?.rows ?? []).map((r) => {
    running = running.plus(r.received).minus(r.paid)
    return { ...r, balance: running }
  })
  const totalIn = rows.reduce((s, r) => s.plus(r.received), new Decimal(0))
  const totalOut = rows.reduce((s, r) => s.plus(r.paid), new Decimal(0))
  const fmt = (d: Date) => d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' })

  return (
    <div className="grid max-w-4xl gap-6">
      <PageHeader title="Cash book" description="Every rupee in and out of one account, with the balance after each entry." />

      <Card className="p-4">
        <PeriodSelector from={period.from} to={period.to} today={today}>
          <form className="flex items-end gap-2">
            <input type="hidden" name="from" value={period.from} />
            <input type="hidden" name="to" value={period.to} />
            <Field label="Account" htmlFor="account">
              <Select id="account" name="account" defaultValue={accountId}>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </Select>
            </Field>
            <Button type="submit" variant="secondary">Show</Button>
          </form>
        </PeriodSelector>
      </Card>

      {!ledger ? (
        <Card><EmptyState title="No accounts yet" description="Add one from the Accounts page." /></Card>
      ) : (
        <Card>
          <Table>
            <thead>
              <tr>
                <Th>Date</Th>
                <Th>Particulars</Th>
                <Th numeric>Money in</Th>
                <Th numeric>Money out</Th>
                <Th numeric>Balance</Th>
              </tr>
            </thead>
            <tbody>
              <tr className="bg-canvas">
                <Td>{fmt(from)}</Td>
                <Td className="font-medium">Opening balance</Td>
                <Td numeric />
                <Td numeric />
                <Td numeric className="font-medium">{formatRupees(ledger.opening)}</Td>
              </tr>
              {rows.length === 0 && (
                <tr><Td className="text-muted" colSpan={5}>No entries in this period.</Td></tr>
              )}
              {rows.map((r, i) => (
                <tr key={i} className="hover:bg-canvas">
                  <Td className="whitespace-nowrap">{fmt(r.date)}</Td>
                  <Td>
                    <span className="text-xs text-muted">{r.kind}</span>
                    <span className="block">{r.particulars}</span>
                  </Td>
                  <Td numeric className="text-positive">{r.received.isZero() ? '' : formatRupees(r.received)}</Td>
                  <Td numeric>{r.paid.isZero() ? '' : formatRupees(r.paid)}</Td>
                  <Td numeric className={r.balance.isNegative() ? 'text-danger' : ''}>{formatRupees(r.balance)}</Td>
                </tr>
              ))}
              <tr className="border-t border-line font-semibold">
                <Td />
                <Td>Closing balance</Td>
                <Td numeric>{formatRupees(totalIn)}</Td>
                <Td numeric>{formatRupees(totalOut)}</Td>
                <Td numeric>{formatRupees(running)}</Td>
              </tr>
            </tbody>
          </Table>
        </Card>
      )}
      <p className="text-xs text-muted">Cheques appear here once they have cleared.</p>
    </div>
  )
}
