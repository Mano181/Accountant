import { requireOwnerBusiness } from '@/lib/roles'
import { computeGstr3b } from '@/lib/gstr3b'
import { formatINR, formatRupees } from '@/lib/gst'
import { todayIST } from '@/lib/dates'
import { presetPeriod } from '@/lib/period-range'
import { reportMonth } from '@/lib/report-period'
import { PeriodSelector } from '@/components/period-selector'
import Decimal from 'decimal.js'
import { PageHeader, Card, CardHeader, Table, Th, Td, LinkButton } from '@/components/ui'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'GSTR-3B — Accountant' }

export default async function Gstr3bPage(
  props: { searchParams: Promise<{ from?: string; to?: string; month?: string }> },
) {
  const sp = await props.searchParams
  const { business } = await requireOwnerBusiness()

  const { period, month, exact, today } = await reportMonth(sp, presetPeriod('this-month', todayIST()))

  const [yearStr, mStr] = month.split('-')
  const year = parseInt(yearStr, 10)
  const m = parseInt(mStr, 10)

  const data = await computeGstr3b(business.id, year, m)

  const monthLabel = new Date(Date.UTC(year, m - 1, 1)).toLocaleDateString('en-IN', {
    month: 'long', year: 'numeric', timeZone: 'UTC',
  })

  function taxRow(label: string, split: { taxableValue: Decimal; igst: Decimal; cgst: Decimal; sgst: Decimal }, muted = false) {
    const total = split.igst.plus(split.cgst).plus(split.sgst)
    return (
      <tr className={`hover:bg-canvas${muted ? ' text-muted' : ''}`}>
        <Td>{label}</Td>
        <Td numeric>{formatRupees(split.taxableValue)}</Td>
        <Td numeric>{formatRupees(split.igst)}</Td>
        <Td numeric>{formatRupees(split.cgst)}</Td>
        <Td numeric>{formatRupees(split.sgst)}</Td>
        <Td numeric className="font-medium">{formatRupees(total)}</Td>
      </tr>
    )
  }

  const totalNetTax = data.netTaxPayable.igst.plus(data.netTaxPayable.cgst).plus(data.netTaxPayable.sgst)

  return (
    <div className="grid gap-6 max-w-4xl">
      <PageHeader
        title="GSTR-3B"
        description={`Monthly tax summary · ${monthLabel}`}
        action={
          <div className="flex gap-2">
            <LinkButton href="/reports/pl" variant="secondary">P&amp;L</LinkButton>
            <LinkButton href="/reports/balance-sheet" variant="secondary">Balance Sheet</LinkButton>
          </div>
        }
      />

      <Card className="p-4">
        <PeriodSelector from={period.from} to={period.to} today={today} />
        {!exact && (
          <p role="status" className="mt-3 rounded-md bg-warning-tint px-3 py-2 text-sm text-warning">
            GSTR-3B is filed one month at a time, so this shows {monthLabel}, the month of the From date.
          </p>
        )}
      </Card>

      {/* 3.1 Outward supplies */}
      <Card>
        <CardHeader
          title="3.1 — Outward taxable supplies"
          description="Sales invoices (GST only). Credit notes are shown as deductions."
        />
        <Table>
          <thead>
            <tr>
              <Th>Description</Th>
              <Th numeric>Taxable value</Th>
              <Th numeric>IGST</Th>
              <Th numeric>CGST</Th>
              <Th numeric>SGST</Th>
              <Th numeric>Total tax</Th>
            </tr>
          </thead>
          <tbody>
            {taxRow('3.1(a) B2B — Registered buyers', data.outwardB2B)}
            {taxRow('3.1(a) B2C — Unregistered / walk-in', data.outwardB2C)}
            <tr className="font-semibold border-t border-line">
              <Td>Gross outward</Td>
              <Td numeric>{formatRupees(data.outwardTotal.taxableValue)}</Td>
              <Td numeric>{formatRupees(data.outwardTotal.igst)}</Td>
              <Td numeric>{formatRupees(data.outwardTotal.cgst)}</Td>
              <Td numeric>{formatRupees(data.outwardTotal.sgst)}</Td>
              <Td numeric>{formatRupees(data.outwardTotal.igst.plus(data.outwardTotal.cgst).plus(data.outwardTotal.sgst))}</Td>
            </tr>
            {data.salesReturns.taxableValue.greaterThan(0) &&
              taxRow('Less: Credit notes (sales returns)', data.salesReturns, true)}
            <tr className="font-semibold bg-canvas">
              <Td>Net outward (3.1a)</Td>
              <Td numeric>{formatRupees(data.netOutward.taxableValue)}</Td>
              <Td numeric>{formatRupees(data.netOutward.igst)}</Td>
              <Td numeric>{formatRupees(data.netOutward.cgst)}</Td>
              <Td numeric>{formatRupees(data.netOutward.sgst)}</Td>
              <Td numeric>{formatRupees(data.netOutward.igst.plus(data.netOutward.cgst).plus(data.netOutward.sgst))}</Td>
            </tr>
          </tbody>
        </Table>
      </Card>

      {/* 4A ITC */}
      <Card>
        <CardHeader
          title="4A(5) — Eligible Input Tax Credit"
          description="Tax paid on purchases. Debit notes are shown as reductions."
        />
        <Table>
          <thead>
            <tr>
              <Th>Description</Th>
              <Th numeric>Taxable value</Th>
              <Th numeric>IGST</Th>
              <Th numeric>CGST</Th>
              <Th numeric>SGST</Th>
              <Th numeric>Total ITC</Th>
            </tr>
          </thead>
          <tbody>
            {taxRow('4A(5) ITC on bills from registered suppliers', data.itcPurchases)}
            {data.itcReverseCharge.taxableValue.greaterThan(0) &&
              taxRow('4A(3) ITC on reverse-charge purchases', data.itcReverseCharge)}
            {data.itcExpenses.taxableValue.greaterThan(0) &&
              taxRow('ITC on expenses (rent, repairs, etc.)', data.itcExpenses)}
            {data.purchaseReturns.taxableValue.greaterThan(0) &&
              taxRow('Less: Debit notes (purchase returns)', data.purchaseReturns, true)}
            <tr className="font-semibold bg-canvas">
              <Td>Net ITC available</Td>
              <Td numeric>{formatRupees(data.netItc.taxableValue)}</Td>
              <Td numeric>{formatRupees(data.netItc.igst)}</Td>
              <Td numeric>{formatRupees(data.netItc.cgst)}</Td>
              <Td numeric>{formatRupees(data.netItc.sgst)}</Td>
              <Td numeric>{formatRupees(data.netItc.igst.plus(data.netItc.cgst).plus(data.netItc.sgst))}</Td>
            </tr>
          </tbody>
        </Table>
      </Card>

      {/* 6.1 Net tax payable */}
      <Card>
        <CardHeader
          title="6.1 — Net tax payable"
          description="Outward tax liability minus eligible ITC."
        />
        <Table>
          <thead>
            <tr>
              <Th>Description</Th>
              <Th numeric>IGST</Th>
              <Th numeric>CGST</Th>
              <Th numeric>SGST</Th>
              <Th numeric>Total</Th>
            </tr>
          </thead>
          <tbody>
            <tr className="hover:bg-canvas">
              <Td>Outward tax</Td>
              <Td numeric>{formatRupees(data.netOutward.igst)}</Td>
              <Td numeric>{formatRupees(data.netOutward.cgst)}</Td>
              <Td numeric>{formatRupees(data.netOutward.sgst)}</Td>
              <Td numeric>{formatRupees(data.netOutward.igst.plus(data.netOutward.cgst).plus(data.netOutward.sgst))}</Td>
            </tr>
            <tr className="hover:bg-canvas text-muted">
              <Td>Less: ITC</Td>
              <Td numeric>−₹{formatINR(data.netItc.igst)}</Td>
              <Td numeric>−₹{formatINR(data.netItc.cgst)}</Td>
              <Td numeric>−₹{formatINR(data.netItc.sgst)}</Td>
              <Td numeric>−₹{formatINR(data.netItc.igst.plus(data.netItc.cgst).plus(data.netItc.sgst))}</Td>
            </tr>
            <tr className={`font-bold text-base border-t border-line ${totalNetTax.greaterThan(0) ? 'text-danger' : 'text-positive'}`}>
              <Td>Net tax payable</Td>
              <Td numeric>{formatRupees(data.netTaxPayable.igst)}</Td>
              <Td numeric>{formatRupees(data.netTaxPayable.cgst)}</Td>
              <Td numeric>{formatRupees(data.netTaxPayable.sgst)}</Td>
              <Td numeric>{formatRupees(totalNetTax)}</Td>
            </tr>
          </tbody>
        </Table>
      </Card>

      {(data.rcmInward.taxableValue.greaterThan(0) || data.purchasesNotClaimed.taxableValue.greaterThan(0)) && (
        <Card>
          <CardHeader
            title="Reverse charge and unclaimed bills"
            description="Shown so nothing is missed. These are not part of the net payable above."
          />
          <Table>
            <thead>
              <tr>
                <Th>Description</Th>
                <Th numeric>Taxable value</Th>
                <Th numeric>IGST</Th>
                <Th numeric>CGST</Th>
                <Th numeric>SGST</Th>
                <Th numeric>Total tax</Th>
              </tr>
            </thead>
            <tbody>
              {data.rcmInward.taxableValue.greaterThan(0) &&
                taxRow('3.1(d) Reverse charge: tax you pay in cash, then claim as ITC 4A(3)', data.rcmInward)}
              {data.purchasesNotClaimed.taxableValue.greaterThan(0) &&
                taxRow('Bills from unregistered suppliers: no ITC can be claimed', data.purchasesNotClaimed, true)}
            </tbody>
          </Table>
        </Card>
      )}

      <p className="text-xs text-muted">
        Note: This is a summary for reference. Always verify figures in the GST portal before filing.
        Non-GST invoices and bills are excluded. ITC eligibility depends on your business type and GST rules.
      </p>
    </div>
  )
}
