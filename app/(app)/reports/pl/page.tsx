import { requireOwnerBusiness } from '@/lib/roles'
import { profitAndLoss, indianFYStart, indianFYEnd, fyLabel } from '@/lib/reports'
import { formatINR, money } from '@/lib/gst'
import { PageHeader, Card, CardHeader, Table, Td, LinkButton, Input, Button, Field } from '@/components/ui'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Profit & Loss — Accountant' }

export default async function PLPage(
  props: { searchParams: Promise<{ from?: string; to?: string }> },
) {
  const { from: fromStr, to: toStr } = await props.searchParams
  const { business } = await requireOwnerBusiness()

  const now = new Date()
  const defaultFrom = indianFYStart(now)
  const defaultTo = indianFYEnd(now)

  const from = fromStr ? new Date(fromStr + 'T00:00:00Z') : defaultFrom
  const to = toStr ? new Date(toStr + 'T00:00:00Z') : defaultTo

  const pl = await profitAndLoss(business.id, from, to)

  const fromLabel = from.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' })
  const toLabel = new Date(to.getTime() - 86400000).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' })
  const isProfit = pl.netProfit.greaterThanOrEqualTo(0)

  return (
    <div className="grid gap-6 max-w-2xl">
      <PageHeader
        title="Profit & Loss"
        description={`${fromLabel} — ${toLabel}`}
        action={
          <div className="flex gap-2">
            <LinkButton href="/reports/balance-sheet" variant="secondary">Balance Sheet</LinkButton>
          </div>
        }
      />

      {/* Date range picker */}
      <Card className="p-4">
        <form className="flex flex-wrap items-end gap-3">
          <Field label="From" htmlFor="from"><Input name="from" type="date" defaultValue={from.toISOString().slice(0, 10)} /></Field>
          <Field label="To (exclusive)" htmlFor="to"><Input name="to" type="date" defaultValue={to.toISOString().slice(0, 10)} /></Field>
          <Button type="submit">Apply</Button>
          <LinkButton href={`/reports/pl?from=${defaultFrom.toISOString().slice(0, 10)}&to=${defaultTo.toISOString().slice(0, 10)}`} variant="secondary">{fyLabel(now)}</LinkButton>
        </form>
      </Card>

      {/* Revenue */}
      <Card>
        <CardHeader title="Revenue" />
        <Table>
          <tbody>
            <tr className="hover:bg-canvas">
              <Td>Gross sales (ex-GST)</Td>
              <Td numeric>₹{formatINR(pl.grossRevenue)}</Td>
            </tr>
            {pl.salesReturns.greaterThan(0) && (
              <tr className="hover:bg-canvas">
                <Td className="text-muted">Less: Sales returns (credit notes)</Td>
                <Td numeric className="text-muted">−₹{formatINR(pl.salesReturns)}</Td>
              </tr>
            )}
            <tr className="font-semibold border-t border-line">
              <Td>Net revenue</Td>
              <Td numeric>₹{formatINR(pl.netRevenue)}</Td>
            </tr>
          </tbody>
        </Table>
      </Card>

      {/* Cost of sales */}
      <Card>
        <CardHeader title="Cost of sales" />
        <Table>
          <tbody>
            <tr className="hover:bg-canvas">
              <Td>Gross purchases (ex-GST)</Td>
              <Td numeric>₹{formatINR(pl.grossPurchases)}</Td>
            </tr>
            {pl.purchaseReturns.greaterThan(0) && (
              <tr className="hover:bg-canvas">
                <Td className="text-muted">Less: Purchase returns (debit notes)</Td>
                <Td numeric className="text-muted">−₹{formatINR(pl.purchaseReturns)}</Td>
              </tr>
            )}
            <tr className="font-semibold border-t border-line">
              <Td>Net purchases</Td>
              <Td numeric>₹{formatINR(pl.netPurchases)}</Td>
            </tr>
          </tbody>
        </Table>
      </Card>

      {/* Gross profit */}
      <Card className="p-4">
        <div className="flex justify-between items-center">
          <span className="font-semibold">Gross profit</span>
          <span className={`money text-lg font-semibold ${pl.grossProfit.greaterThanOrEqualTo(0) ? 'text-positive' : 'text-danger'}`}>
            ₹{formatINR(pl.grossProfit)}
          </span>
        </div>
        {pl.netRevenue.greaterThan(0) && (
          <p className="text-xs text-muted mt-1">
            Gross margin: {money(pl.grossProfit.div(pl.netRevenue).times(100)).toFixed(1)}%
          </p>
        )}
      </Card>

      {/* Operating expenses */}
      {pl.expensesByCategory.length > 0 && (
        <Card>
          <CardHeader title="Operating expenses" />
          <Table>
            <tbody>
              {pl.expensesByCategory.map((e) => (
                <tr key={e.category} className="hover:bg-canvas">
                  <Td>{e.category}</Td>
                  <Td numeric>₹{formatINR(e.amount)}</Td>
                </tr>
              ))}
              <tr className="font-semibold border-t border-line">
                <Td>Total expenses</Td>
                <Td numeric>₹{formatINR(pl.totalExpenses)}</Td>
              </tr>
            </tbody>
          </Table>
        </Card>
      )}

      {/* Net profit */}
      <Card className="p-4">
        <div className="flex justify-between items-center">
          <span className="font-semibold text-base">{isProfit ? 'Net profit' : 'Net loss'}</span>
          <span className={`money text-xl font-bold ${isProfit ? 'text-positive' : 'text-danger'}`}>
            ₹{formatINR(pl.netProfit.abs())}
          </span>
        </div>
        {pl.netRevenue.greaterThan(0) && (
          <p className="text-xs text-muted mt-1">
            Net margin: {money(pl.netProfit.div(pl.netRevenue).times(100)).toFixed(1)}%
          </p>
        )}
      </Card>
    </div>
  )
}
