import Link from 'next/link'
import { requireOwnerBusiness } from '@/lib/roles'
import { balanceSheet } from '@/lib/reports'
import { formatINR } from '@/lib/gst'
import { todayIST } from '@/lib/dates'
import { PageHeader, Card, CardHeader, Table, Td, LinkButton, Input, Button, Field } from '@/components/ui'
import type { Metadata } from 'next'
import type Decimal from 'decimal.js'

export const metadata: Metadata = { title: 'Balance Sheet — Accountant' }

function Row({ label, hint, value, show = true, muted = false }: { label: string; hint?: string; value: Decimal; show?: boolean; muted?: boolean }) {
  if (!show) return null
  return (
    <tr className="hover:bg-canvas">
      <Td className={muted ? 'text-muted' : undefined}>
        {label}
        {hint && <span className="block text-xs text-muted">{hint}</span>}
      </Td>
      <Td numeric className={muted ? 'text-muted' : undefined}>₹{formatINR(value)}</Td>
    </tr>
  )
}

export default async function BalanceSheetPage(props: { searchParams: Promise<{ asOf?: string }> }) {
  const { asOf: asOfStr } = await props.searchParams
  const { business } = await requireOwnerBusiness()

  // Default: through today (exclusive end = the start of tomorrow, India date)
  const today = todayIST()
  const defaultAsOf = new Date(today.getTime() + 86_400_000)
  const asOf = asOfStr && /^\d{4}-\d{2}-\d{2}$/.test(asOfStr) ? new Date(asOfStr + 'T00:00:00Z') : defaultAsOf

  const bs = await balanceSheet(business.id, asOf)
  const shownDate = new Date(asOf.getTime() - 86_400_000)
  const displayDate = shownDate.toLocaleDateString('en-IN', { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'UTC' })
  const total = (d: Decimal) => `₹${formatINR(d)}`

  return (
    <div className="grid max-w-2xl gap-6">
      <PageHeader
        title="Balance Sheet"
        description={`As of ${displayDate}`}
        action={<LinkButton href="/reports/pl" variant="secondary">Profit & Loss</LinkButton>}
      />

      <Card className="p-4">
        <form className="flex flex-wrap items-end gap-3">
          <Field label="As of date" htmlFor="asOf">
            <Input id="asOf" name="asOf" type="date" defaultValue={shownDate.toISOString().slice(0, 10)} />
          </Field>
          <Button type="submit">Apply</Button>
        </form>
      </Card>

      {/* Does it balance? */}
      <Card className="p-4">
        {bs.balanced ? (
          <p className="text-sm font-medium text-positive" role="status">
            ✓ Balanced. What you own equals what you owe plus your capital.
          </p>
        ) : (
          <div role="alert">
            <p className="text-sm font-medium text-danger">
              Out of balance by ₹{formatINR(bs.difference.abs())}
            </p>
            <p className="mt-1 text-xs text-muted">
              Something was recorded on one side only. The usual causes are a payment, expense or loan entered without an
              account, or stock changed outside the app. Tell whoever looks after your software.
            </p>
          </div>
        )}
      </Card>

      {/* Assets */}
      <Card>
        <CardHeader title="What you own" description="Assets" />
        <Table>
          <tbody>
            <Row label="Cash in hand" value={bs.cash} />
            <Row label="Bank and UPI accounts" value={bs.bank} />
            <Row label="Cheques received, not yet cleared" value={bs.chequesInHand} show={!bs.chequesInHand.isZero()} />
            <Row label="Customers owe you" hint="Unpaid invoices and opening balances" value={bs.accountsReceivable} />
            <Row label="Stock (at cost)" value={bs.inventoryValue} />
            <Row label="Fixed assets" hint="Vehicles, machines and the like, less depreciation" value={bs.fixedAssets} show={!bs.fixedAssets.isZero()} />
            <Row label="Advances paid to suppliers" value={bs.supplierAdvances} show={!bs.supplierAdvances.isZero()} />
            <Row label="GST credit to claim" hint="Input credit more than the GST you owe" value={bs.gstInputCredit} show={!bs.gstInputCredit.isZero()} />
            <tr className="border-t border-line font-semibold">
              <Td>Total assets</Td>
              <Td numeric>{total(bs.totalAssets)}</Td>
            </tr>
          </tbody>
        </Table>
        <p className="px-4 pb-3 text-xs text-muted">
          <Link href="/accounts" className="text-brand hover:underline">See each account</Link>
        </p>
      </Card>

      {/* Liabilities */}
      <Card>
        <CardHeader title="What you owe" description="Liabilities" />
        <Table>
          <tbody>
            <Row label="You owe suppliers" value={bs.accountsPayable} />
            <Row label="Cheques you issued, not yet cleared" hint="Bills are settled; the money is still in your bank" value={bs.chequesIssued} show={!bs.chequesIssued.isZero()} />
            <Row label="Advances held for customers" hint="Money customers paid ahead of an invoice" value={bs.customerAdvances} show={!bs.customerAdvances.isZero()} />
            <Row label="Loans" hint="Borrowed, less what you have repaid" value={bs.loansOutstanding} show={!bs.loansOutstanding.isZero()} />
            <Row label="GST to pay" hint="Tax charged on sales less input credit and tax already paid" value={bs.gstPayable} show={!bs.gstPayable.isZero()} />
            <tr className="border-t border-line font-semibold">
              <Td>Total liabilities</Td>
              <Td numeric>{total(bs.totalLiabilities)}</Td>
            </tr>
          </tbody>
        </Table>
      </Card>

      {/* Equity */}
      <Card>
        <CardHeader title="Your capital" description="What is left for you once everything owed is paid." />
        <Table>
          <tbody>
            <Row label="Starting capital" hint="Opening cash, bank, stock and balances when you began, less what you owed" value={bs.capital} />
            <Row label="Less: owner drawings" hint="Money you took out for yourself" value={bs.drawings.negated()} show={!bs.drawings.isZero()} />
            <tr className="hover:bg-canvas">
              <Td>Profit earned since you began</Td>
              <Td numeric className={bs.retainedEarnings.isNegative() ? 'text-danger' : 'text-positive'}>
                {bs.retainedEarnings.isNegative() ? '−' : ''}₹{formatINR(bs.retainedEarnings.abs())}
              </Td>
            </tr>
            <tr className="border-t border-line font-semibold">
              <Td>Total capital</Td>
              <Td numeric>{total(bs.totalEquity)}</Td>
            </tr>
          </tbody>
        </Table>
      </Card>

      <Card className="p-4">
        <div className="grid gap-2 text-sm">
          <div className="flex justify-between">
            <span className="text-muted">Total assets</span>
            <span className="money font-medium">{total(bs.totalAssets)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted">Liabilities + capital</span>
            <span className="money font-medium">{total(bs.totalLiabilities.plus(bs.totalEquity))}</span>
          </div>
        </div>
      </Card>
    </div>
  )
}
