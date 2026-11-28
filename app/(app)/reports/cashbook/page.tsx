import { requireOwnerBusiness } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { accountLedger } from '@/lib/accounts'
import { formatINR } from '@/lib/gst'
import { istMonthRange } from '@/lib/dates'
import { PageHeader, Card, Table, Th, Td, Input, Select, Button, Field, EmptyState } from '@/components/ui'
import Decimal from 'decimal.js'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Cash book — Accountant' }

const DATE = /^\d{4}-\d{2}-\d{2}$/

export default async function CashBookPage(props: { searchParams: Promise<{ account?: string; from?: string; to?: string }> }) {
  const sp = await props.searchParams
  const { business } = await requireOwnerBusiness()

  const accounts = await prisma.moneyAccount.findMany({ where: { businessId: business.id }, orderBy: [{ type: 'asc' }, { createdAt: 'asc' }] })
  const accountId = accounts.find((a) => a.id === sp.account)?.id ?? accounts[0]?.id

  const month = istMonthRange()
  const from = sp.from && DATE.test(sp.from) ? new Date(sp.from + 'T00:00:00Z') : month.start
  // "To" is shown inclusive but queried exclusive
  const toInclusive = sp.to && DATE.test(sp.to) ? new Date(sp.to + 'T00:00:00Z') : new Date(month.end.getTime() - 86_400_000)
  const to = new Date(toInclusive.getTime() + 86_400_000)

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
        <form className="flex flex-wrap items-end gap-3">
          <Field label="Account" htmlFor="account">
            <Select id="account" name="account" defaultValue={accountId}>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </Select>
          </Field>
          <Field label="From" htmlFor="from"><Input id="from" name="from" type="date" defaultValue={from.toISOString().slice(0, 10)} /></Field>
          <Field label="To" htmlFor="to"><Input id="to" name="to" type="date" defaultValue={toInclusive.toISOString().slice(0, 10)} /></Field>
          <Button type="submit">Show</Button>
        </form>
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
                <Td numeric className="font-medium">₹{formatINR(ledger.opening)}</Td>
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
                  <Td numeric className="text-positive">{r.received.isZero() ? '' : `₹${formatINR(r.received)}`}</Td>
                  <Td numeric>{r.paid.isZero() ? '' : `₹${formatINR(r.paid)}`}</Td>
                  <Td numeric className={r.balance.isNegative() ? 'text-danger' : ''}>₹{formatINR(r.balance)}</Td>
                </tr>
              ))}
              <tr className="border-t border-line font-semibold">
                <Td />
                <Td>Closing balance</Td>
                <Td numeric>₹{formatINR(totalIn)}</Td>
                <Td numeric>₹{formatINR(totalOut)}</Td>
                <Td numeric>₹{formatINR(running)}</Td>
              </tr>
            </tbody>
          </Table>
        </Card>
      )}
      <p className="text-xs text-muted">Cheques appear here once they have cleared.</p>
    </div>
  )
}
