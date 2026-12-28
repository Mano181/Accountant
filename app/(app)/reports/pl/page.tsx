import { requireOwnerBusiness } from '@/lib/roles'
import { profitAndLoss } from '@/lib/reports'
import { formatINR, money, formatRupees } from '@/lib/gst'
import { todayIST } from '@/lib/dates'
import { presetPeriod } from '@/lib/period-range'
import { reportPeriod } from '@/lib/report-period'
import { plTrend } from '@/lib/report-trends'
import { PeriodSelector } from '@/components/period-selector'
import { BarsChart } from '@/components/charts'
import { PageHeader, Card, CardHeader, Table, Td, LinkButton } from '@/components/ui'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Profit & Loss — Accountant' }

export default async function PLPage(
  props: { searchParams: Promise<{ from?: string; to?: string }> },
) {
  const sp = await props.searchParams
  const { business } = await requireOwnerBusiness()

  const now = todayIST()
  const { period, today, fromDate: from, toExclusive: to } = await reportPeriod(sp, presetPeriod('this-fy', now))

  const [pl, trend] = await Promise.all([profitAndLoss(business.id, from, to), plTrend(business.id, period)])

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

      <Card className="p-4">
        <PeriodSelector from={period.from} to={period.to} today={today} />
      </Card>

      {trend.length > 1 && (
        <Card className="p-4">
          <p className="mb-2 text-sm font-medium">Month by month</p>
          <BarsChart
            rows={trend}
            series={[
              { key: 'revenue', name: 'Net sales (ex-GST)', color: 'var(--color-brand)' },
              { key: 'profit', name: 'Net profit', color: 'var(--color-positive)' },
            ]}
            summary={`Net sales and net profit for each month from ${fromLabel} to ${toLabel}.`}
          />
        </Card>
      )}

      {/* Revenue */}
      <Card>
        <CardHeader title="Revenue" />
        <Table>
          <tbody>
            <tr className="hover:bg-canvas">
              <Td>Gross sales (ex-GST)</Td>
              <Td numeric>{formatRupees(pl.grossRevenue)}</Td>
            </tr>
            {pl.salesReturns.greaterThan(0) && (
              <tr className="hover:bg-canvas">
                <Td className="text-muted">Less: Sales returns (credit notes)</Td>
                <Td numeric className="text-muted">−₹{formatINR(pl.salesReturns)}</Td>
              </tr>
            )}
            <tr className="font-semibold border-t border-line">
              <Td>Net revenue</Td>
              <Td numeric>{formatRupees(pl.netRevenue)}</Td>
            </tr>
          </tbody>
        </Table>
      </Card>

      {/* Cost of goods sold */}
      <Card>
        <CardHeader
          title="Cost of goods sold"
          description="What the goods you sold cost you, taken from your stock records."
        />
        <Table>
          <tbody>
            <tr className="hover:bg-canvas">
              <Td>Cost of goods sold</Td>
              <Td numeric>{formatRupees(pl.costOfGoodsSold)}</Td>
            </tr>
          </tbody>
        </Table>
      </Card>

      {/* Gross profit */}
      <Card className="p-4">
        <div className="flex justify-between items-center">
          <span className="font-semibold">Gross profit</span>
          <span className={`money text-lg font-semibold ${pl.grossProfit.greaterThanOrEqualTo(0) ? 'text-positive' : 'text-danger'}`}>
            {formatRupees(pl.grossProfit)}
          </span>
        </div>
        {pl.netRevenue.greaterThan(0) && (
          <p className="text-xs text-muted mt-1">
            Gross margin: {money(pl.grossProfit.div(pl.netRevenue).times(100)).toFixed(1)}%
          </p>
        )}
      </Card>

      {/* Running costs and other items */}
      <Card>
        <CardHeader title="Expenses and other items" />
        <Table>
          <tbody>
            {pl.expensesByCategory.map((e) => (
              <tr key={e.category} className="hover:bg-canvas">
                <Td>{e.category}</Td>
                <Td numeric>−₹{formatINR(e.amount)}</Td>
              </tr>
            ))}
            {pl.badDebts.greaterThan(0) && (
              <tr className="hover:bg-canvas">
                <Td>Bad debts written off</Td>
                <Td numeric>−₹{formatINR(pl.badDebts)}</Td>
              </tr>
            )}
            {pl.depreciation.greaterThan(0) && (
              <tr className="hover:bg-canvas">
                <Td>Depreciation</Td>
                <Td numeric>−₹{formatINR(pl.depreciation)}</Td>
              </tr>
            )}
            {pl.otherIncomeByCategory.map((c) => (
              <tr key={`inc-${c.category}`} className="hover:bg-canvas">
                <Td>{c.category}<span className="block text-xs text-muted">Other income</span></Td>
                <Td numeric className="text-positive">+{formatRupees(c.amount)}</Td>
              </tr>
            ))}
            {pl.discountReceived.greaterThan(0) && (
              <tr className="hover:bg-canvas">
                <Td>Discount received from suppliers</Td>
                <Td numeric className="text-positive">+{formatRupees(pl.discountReceived)}</Td>
              </tr>
            )}
            {pl.loanInterest.greaterThan(0) && (
              <tr className="hover:bg-canvas">
                <Td>Loan interest</Td>
                <Td numeric>−₹{formatINR(pl.loanInterest)}</Td>
              </tr>
            )}
            {!pl.ineligibleGst.isZero() && (
              <tr className="hover:bg-canvas">
                <Td>
                  GST you cannot claim
                  <span className="block text-xs text-muted">On bills from suppliers without a GSTIN.</span>
                </Td>
                <Td numeric>−₹{formatINR(pl.ineligibleGst)}</Td>
              </tr>
            )}
            {!pl.otherPurchaseCosts.isZero() && (
              <tr className="hover:bg-canvas">
                <Td>
                  Purchases not held as stock
                  <span className="block text-xs text-muted">Bill lines with no item, so they are a cost of the period.</span>
                </Td>
                <Td numeric>−₹{formatINR(pl.otherPurchaseCosts)}</Td>
              </tr>
            )}
            {!pl.stockCorrections.isZero() && (
              <tr className="hover:bg-canvas">
                <Td>
                  Stock corrections
                  <span className="block text-xs text-muted">Differences found when counting stock.</span>
                </Td>
                <Td numeric className={pl.stockCorrections.isNegative() ? '' : 'text-positive'}>
                  {pl.stockCorrections.isNegative() ? '−' : '+'}₹{formatINR(pl.stockCorrections.abs())}
                </Td>
              </tr>
            )}
            {!pl.roundOff.isZero() && (
              <tr className="hover:bg-canvas">
                <Td className="text-muted">Rounding on invoices and bills</Td>
                <Td numeric className="text-muted">{pl.roundOff.isNegative() ? '−' : '+'}₹{formatINR(pl.roundOff.abs())}</Td>
              </tr>
            )}
          </tbody>
        </Table>
      </Card>

      {/* How stock moved */}
      <Card>
        <CardHeader title="How your stock moved" description="Stock value at cost over this period." />
        <Table>
          <tbody>
            <tr className="hover:bg-canvas"><Td>Opening stock</Td><Td numeric>{formatRupees(pl.openingStock)}</Td></tr>
            <tr className="hover:bg-canvas"><Td>Add: purchases, less returns to suppliers</Td><Td numeric>+{formatRupees(pl.purchases)}</Td></tr>
            {!pl.newOpeningStock.isZero() && (
              <tr className="hover:bg-canvas"><Td>Add: stock entered for new items</Td><Td numeric>+{formatRupees(pl.newOpeningStock)}</Td></tr>
            )}
            {!pl.stockCorrections.isZero() && (
              <tr className="hover:bg-canvas"><Td>Stock corrections</Td><Td numeric>{pl.stockCorrections.isNegative() ? '−' : '+'}₹{formatINR(pl.stockCorrections.abs())}</Td></tr>
            )}
            <tr className="hover:bg-canvas"><Td>Less: cost of goods sold</Td><Td numeric>−₹{formatINR(pl.costOfGoodsSold)}</Td></tr>
            <tr className="font-semibold border-t border-line"><Td>Closing stock</Td><Td numeric>{formatRupees(pl.closingStock)}</Td></tr>
          </tbody>
        </Table>
      </Card>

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
