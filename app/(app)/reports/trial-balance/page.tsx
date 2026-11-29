import Link from 'next/link'
import Decimal from 'decimal.js'
import { requireOwnerBusiness } from '@/lib/roles'
import { trialBalance } from '@/lib/ledger-reports'
import { formatINR } from '@/lib/gst'
import { todayIST } from '@/lib/dates'
import { PageHeader, Card, Table, Th, Td, Input, Button, Field } from '@/components/ui'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Trial balance — Accountant' }

const GROUPS = [
  { group: 'ASSET', title: 'Assets' },
  { group: 'LIABILITY', title: 'Liabilities' },
  { group: 'EQUITY', title: 'Capital' },
  { group: 'INCOME', title: 'Income' },
  { group: 'EXPENSE', title: 'Expenses' },
] as const

export default async function TrialBalancePage(props: { searchParams: Promise<{ asOf?: string }> }) {
  const { asOf: asOfStr } = await props.searchParams
  const { business } = await requireOwnerBusiness()

  const today = todayIST()
  const defaultAsOf = new Date(today.getTime() + 86_400_000)
  const asOf = asOfStr && /^\d{4}-\d{2}-\d{2}$/.test(asOfStr) ? new Date(asOfStr + 'T00:00:00Z') : defaultAsOf
  const shown = new Date(asOf.getTime() - 86_400_000)

  const tb = await trialBalance(business.id, asOf)
  const balanced = tb.debit.minus(tb.credit).abs().lessThan(0.005)
  // Net balances: what each account carries on its debit or credit side
  const debitTotal = tb.rows.reduce((t, r) => (r.balance.greaterThan(0) ? t.plus(r.balance) : t), new Decimal(0))
  const creditTotal = tb.rows.reduce((t, r) => (r.balance.isNegative() ? t.minus(r.balance) : t), new Decimal(0))

  return (
    <div className="grid max-w-3xl gap-6">
      <PageHeader
        title="Trial balance"
        description={`Every account in your books as of ${shown.toLocaleDateString('en-IN', { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'UTC' })}. Debits and credits must match.`}
      />

      <Card className="p-4">
        <form className="flex flex-wrap items-end gap-3">
          <Field label="As of date" htmlFor="asOf">
            <Input id="asOf" name="asOf" type="date" defaultValue={shown.toISOString().slice(0, 10)} />
          </Field>
          <Button type="submit">Apply</Button>
        </form>
      </Card>

      {tb.rows.length === 0 ? (
        <Card className="p-4 text-sm text-muted">Nothing is posted yet.</Card>
      ) : (
        <Card>
          <Table>
            <thead>
              <tr>
                <Th>Account</Th>
                <Th numeric>Debit</Th>
                <Th numeric>Credit</Th>
              </tr>
            </thead>
            <tbody>
              {GROUPS.map(({ group, title }) => {
                const rows = tb.rows.filter((r) => r.group === group && !r.balance.isZero())
                if (rows.length === 0) return null
                return [
                  <tr key={group}>
                    <Td className="bg-canvas text-xs font-semibold uppercase tracking-wide text-muted" colSpan={3}>{title}</Td>
                  </tr>,
                  ...rows.map((r) => (
                    <tr key={r.key} className="hover:bg-canvas">
                      <Td>
                        <Link href={`/reports/ledger?account=${encodeURIComponent(r.key)}`} className="text-brand hover:underline">{r.name}</Link>
                      </Td>
                      <Td numeric>{r.balance.greaterThan(0) ? `₹${formatINR(r.balance)}` : ''}</Td>
                      <Td numeric>{r.balance.isNegative() ? `₹${formatINR(r.balance.negated())}` : ''}</Td>
                    </tr>
                  )),
                ]
              })}
              <tr className="border-t border-line font-semibold">
                <Td>Total</Td>
                <Td numeric>₹{formatINR(debitTotal)}</Td>
                <Td numeric>₹{formatINR(creditTotal)}</Td>
              </tr>
            </tbody>
          </Table>
          <p className={`px-4 py-3 text-sm font-medium ${balanced ? 'text-positive' : 'text-danger'}`} role="status">
            {balanced ? '✓ Debits equal credits.' : 'Debits and credits do not match: something is wrong in the books.'}
          </p>
        </Card>
      )}
    </div>
  )
}
