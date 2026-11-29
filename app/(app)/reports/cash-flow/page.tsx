import { requireOwnerBusiness } from '@/lib/roles'
import { cashFlow } from '@/lib/ledger-reports'
import { indianFYStart, indianFYEnd, fyLabel } from '@/lib/reports'
import { formatINR } from '@/lib/gst'
import { todayIST } from '@/lib/dates'
import { PageHeader, Card, CardHeader, Table, Td, LinkButton, Input, Button, Field } from '@/components/ui'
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
  const { from: fromStr, to: toStr } = await props.searchParams
  const { business } = await requireOwnerBusiness()

  const now = todayIST()
  const valid = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00Z`) : null)
  const from = valid(fromStr) ?? indianFYStart(now)
  const to = valid(toStr) ?? indianFYEnd(now)

  const cf = await cashFlow(business.id, from, to)
  const shown = (d: Date) => d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' })

  return (
    <div className="grid max-w-2xl gap-6">
      <PageHeader title="Cash flow" description={`Where your cash and bank money came from and went, ${shown(from)} to ${shown(new Date(to.getTime() - 86_400_000))}.`} />

      <Card className="p-4">
        <form className="flex flex-wrap items-end gap-3">
          <Field label="From" htmlFor="from"><Input id="from" name="from" type="date" defaultValue={from.toISOString().slice(0, 10)} /></Field>
          <Field label="To (exclusive)" htmlFor="to"><Input id="to" name="to" type="date" defaultValue={to.toISOString().slice(0, 10)} /></Field>
          <Button type="submit">Apply</Button>
          <LinkButton href={`/reports/cash-flow?from=${indianFYStart(now).toISOString().slice(0, 10)}&to=${indianFYEnd(now).toISOString().slice(0, 10)}`} variant="secondary">{fyLabel(now)}</LinkButton>
        </form>
      </Card>

      <Card className="p-4">
        <div className="flex justify-between text-sm"><span className="text-muted">Cash and bank at the start</span><span className="money font-medium">₹{formatINR(cf.opening)}</span></div>
      </Card>
      <Section title="Day-to-day business" lines={cf.operating} />
      <Section title="Buying assets" lines={cf.investing} />
      <Section title="Loans and the owner" lines={cf.financing} />
      <Card className="p-4">
        <div className="grid gap-2 text-sm">
          <div className="flex justify-between"><span className="text-muted">Net change</span><span className="money font-medium">{cf.netChange.isNegative() ? '−' : '+'}₹{formatINR(cf.netChange.abs())}</span></div>
          <div className="flex justify-between font-semibold"><span>Cash and bank at the end</span><span className="money">₹{formatINR(cf.closing)}</span></div>
        </div>
        <p className="mt-2 text-xs text-muted">Cheques count once they clear. Moves between your own accounts are left out.</p>
      </Card>
    </div>
  )
}
