import { requireOwnerBusiness } from '@/lib/roles'
import { balanceSheet } from '@/lib/reports'
import { formatINR } from '@/lib/gst'
import { PageHeader, Card, CardHeader, Table, Td, LinkButton, Input, Button, Field } from '@/components/ui'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Balance Sheet — Accountant' }

export default async function BalanceSheetPage(
  props: { searchParams: Promise<{ asOf?: string }> },
) {
  const { asOf: asOfStr } = await props.searchParams
  const { business } = await requireOwnerBusiness()

  const now = new Date()
  // Default: end of today (exclusive = start of tomorrow)
  const defaultAsOf = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1))
  const asOf = asOfStr ? new Date(asOfStr + 'T00:00:00Z') : defaultAsOf

  const bs = await balanceSheet(business.id, asOf)

  const displayDate = new Date(asOf.getTime() - 86400000).toLocaleDateString('en-IN', {
    day: '2-digit', month: 'long', year: 'numeric', timeZone: 'UTC',
  })

  const isBalanced = bs.totalAssets.minus(bs.totalLiabilities).minus(bs.totalEquity).abs().lessThan(1)

  return (
    <div className="grid gap-6 max-w-2xl">
      <PageHeader
        title="Balance Sheet"
        description={`As of ${displayDate}. Approximate: cash and bank balances and GST payable are not included yet.`}
        action={<LinkButton href="/reports/pl" variant="secondary">Profit & Loss</LinkButton>}
      />

      {/* Date picker */}
      <Card className="p-4">
        <form className="flex flex-wrap items-end gap-3">
          <Field label="As of date" htmlFor="asOf">
            <Input name="asOf" type="date" defaultValue={new Date(asOf.getTime() - 86400000).toISOString().slice(0, 10)} />
          </Field>
          <Button type="submit">Apply</Button>
        </form>
      </Card>

      {/* Assets */}
      <Card>
        <CardHeader title="Assets" />
        <Table>
          <tbody>
            <tr className="hover:bg-canvas">
              <Td>Accounts receivable</Td>
              <Td numeric>₹{formatINR(bs.accountsReceivable)}</Td>
            </tr>
            <tr className="hover:bg-canvas">
              <Td>Inventory (at cost)</Td>
              <Td numeric>₹{formatINR(bs.inventoryValue)}</Td>
            </tr>
            {bs.advancePaymentsMade.greaterThan(0) && (
              <tr className="hover:bg-canvas">
                <Td className="text-muted">Advances paid to suppliers</Td>
                <Td numeric className="text-muted">₹{formatINR(bs.advancePaymentsMade)}</Td>
              </tr>
            )}
            <tr className="font-semibold border-t border-line">
              <Td>Total assets</Td>
              <Td numeric>₹{formatINR(bs.totalAssets)}</Td>
            </tr>
          </tbody>
        </Table>
      </Card>

      {/* Liabilities */}
      <Card>
        <CardHeader title="Liabilities" />
        <Table>
          <tbody>
            <tr className="hover:bg-canvas">
              <Td>Accounts payable</Td>
              <Td numeric>₹{formatINR(bs.accountsPayable)}</Td>
            </tr>
            {bs.loansOutstanding.greaterThan(0) && (
              <tr className="hover:bg-canvas">
                <Td>Loans outstanding</Td>
                <Td numeric>₹{formatINR(bs.loansOutstanding)}</Td>
              </tr>
            )}
            {bs.advancePaymentsReceived.greaterThan(0) && (
              <tr className="hover:bg-canvas">
                <Td className="text-muted">Advances received from customers</Td>
                <Td numeric className="text-muted">₹{formatINR(bs.advancePaymentsReceived)}</Td>
              </tr>
            )}
            <tr className="font-semibold border-t border-line">
              <Td>Total liabilities</Td>
              <Td numeric>₹{formatINR(bs.totalLiabilities)}</Td>
            </tr>
          </tbody>
        </Table>
      </Card>

      {/* Equity */}
      <Card>
        <CardHeader
          title="Equity"
          description="Retained earnings = cumulative net profit since the business started."
        />
        <Table>
          <tbody>
            <tr className="hover:bg-canvas">
              <Td>Retained earnings</Td>
              <Td numeric className={bs.retainedEarnings.greaterThanOrEqualTo(0) ? 'text-positive' : 'text-danger'}>
                ₹{formatINR(bs.retainedEarnings)}
              </Td>
            </tr>
            <tr className="font-semibold border-t border-line">
              <Td>Total equity</Td>
              <Td numeric>₹{formatINR(bs.totalEquity)}</Td>
            </tr>
          </tbody>
        </Table>
      </Card>

      {/* Summary */}
      <Card className="p-4">
        <div className="grid gap-2 text-sm">
          <div className="flex justify-between">
            <span className="text-muted">Total assets</span>
            <span className="font-medium money">₹{formatINR(bs.totalAssets)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted">Total liabilities + equity</span>
            <span className="font-medium money">₹{formatINR(bs.totalLiabilities.plus(bs.totalEquity))}</span>
          </div>
          <div className="border-t border-line pt-2 flex justify-between">
            <span className="font-semibold">Difference</span>
            <span className={`font-semibold money ${isBalanced ? 'text-positive' : 'text-warning'}`}>
              ₹{formatINR(bs.totalAssets.minus(bs.totalLiabilities).minus(bs.totalEquity).abs())}
              {isBalanced ? ' ✓ Balanced' : ' (opening balances may cause a gap)'}
            </span>
          </div>
        </div>
      </Card>
    </div>
  )
}
