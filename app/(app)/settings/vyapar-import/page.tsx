import Link from 'next/link'
import { requireOwnerBusiness } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { todayISTString } from '@/lib/dates'
import { cutoverCheck } from '@/lib/vyapar-cutover'
import { runState } from '@/lib/vyapar-history-run'
import { PageHeader, Card, CardHeader, Table, Th, Td } from '@/components/ui'
import { VyaparImportForm } from './vyapar-import-form'
import { HistoryImport } from './history-import'
import { ImportModes } from './import-modes'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Import from Vyapar — Accountant' }

const inr = (s: string) => `₹${Number(s).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export default async function VyaparImportPage() {
  const { business } = await requireOwnerBusiness()
  const [accounts, check, history] = await Promise.all([
    prisma.moneyAccount.findMany({ where: { businessId: business.id }, orderBy: [{ type: 'asc' }, { createdAt: 'asc' }] }),
    cutoverCheck(business.id),
    runState(prisma, business.id),
  ])
  const v = check.vyapar
  const rows = [
    { label: 'Total receivable (customers owe you)', file: v?.receivable ?? null, app: check.app.receivable },
    { label: 'Total payable (you owe suppliers)', file: v?.payable ?? null, app: check.app.payable },
    { label: 'Stock value', file: v?.stockValue ?? null, app: check.app.stockValue },
    { label: 'Cash + bank', file: v?.cashBank ?? null, app: check.app.cashBank },
  ]

  return (
    <div className="grid max-w-4xl gap-6">
      <PageHeader title="Import from Vyapar" description="Bring over a Vyapar backup: either opening balances from a cut-over date, or the whole history." />

      {history.started && (
        <Card>
          <p className="p-4 text-sm">This business came from a full-history Vyapar import. <Link href="/settings/vyapar-import/check" className="underline">Check it against the backup</Link>.</p>
        </Card>
      )}

      <ImportModes
        opening={(
          <div className="grid gap-6">
          <Card>
            <CardHeader title="How to export from Vyapar" />
            <ol className="grid list-decimal gap-1 p-4 pl-8 text-sm text-muted">
              <li><b>Easiest:</b> in Vyapar go to <b>Settings → Backup/Restore → Create backup</b> and share the <b>.vyb</b> file. One file brings parties (with phone, GSTIN, credit limit), items (prices, GST rate, HSN, stock and cost) and balances. Loans and old bills are not imported.</li>
              <li>Or, without a backup: in Vyapar open <b>Reports → Party report → All Party Report</b>, then export to Excel.</li>
              <li>and <b>Reports → Stock detail</b> (Stock Detail Report), then export to Excel. It has quantities only. For stock to carry a value, add the cost by importing items with a Purchase Price (or use Vyapar&apos;s Stock Summary, which has the value).</li>
              <li>Pick the cut-over date below. Customer and supplier balances and cash/bank are &quot;as of&quot; that day. Party and cash/bank openings are not dated in this app (they count from the start); opening stock is dated on the cut-over date. Enter only bills dated on or after it.</li>
              <li>The file is read once and never saved.</li>
            </ol>
          </Card>

          <VyaparImportForm
            defaultDate={todayISTString()}
            accounts={accounts.map((a) => ({ id: a.id, name: a.name, type: a.type, openingBalance: a.openingBalance.toString() }))}
          />

          <Card>
            <CardHeader title="Cut-over check" description="Do the numbers here match Vyapar? Check right after importing, before entering new bills; later differences are normal." />
            <Table>
              <thead><tr><Th>Figure</Th><Th numeric>From your Vyapar files</Th><Th numeric>In this app</Th><Th numeric>Difference</Th><Th>Match</Th></tr></thead>
              <tbody>
                {rows.map((r) => {
                  const diff = r.file === null ? null : (Number(r.app) - Number(r.file))
                  const ok = diff !== null && Math.abs(diff) < 0.5
                  return (
                    <tr key={r.label}>
                      <Td>{r.label}</Td>
                      <Td numeric>{r.file === null ? 'not in the files' : inr(r.file)}</Td>
                      <Td numeric>{inr(r.app)}</Td>
                      <Td numeric>{diff === null ? '—' : inr(diff.toFixed(2))}</Td>
                      <Td>{diff === null ? '—' : ok ? <span className="text-positive">✓</span> : <span className="text-danger">✗</span>}</Td>
                    </tr>
                  )
                })}
              </tbody>
            </Table>
            <div className="grid gap-1 border-t border-line p-4 text-sm">
              <p>
                Books check: {check.ledgerProblems === 0 ? <span className="text-positive">✓ every entry is in the ledger</span> : <span className="text-danger">✗ {check.ledgerProblems} ledger problem(s)</span>}.{' '}
                Balance sheet: {check.balanced ? <span className="text-positive">✓ balances</span> : <span className="text-danger">✗ out by {inr(check.balanceDifference)}</span>}{' '}
                (<Link href="/reports/balance-sheet" className="underline">open balance sheet</Link>).
              </p>
              <p className="text-muted">
                Why it balances: what you own minus what you owe at the start becomes your opening capital, now {inr(check.capital)}. Each opening balance is booked against capital, so the two sides always agree.
              </p>
            </div>
          </Card>
          </div>
        )}
        history={(
          <div className="grid gap-6">
            <HistoryImport />
            <Card>
              <CardHeader title="After the import: switching over" />
              <ul className="grid list-disc gap-2 p-4 pl-8 text-sm text-muted">
                <li>Take a <b>fresh backup on the day you stop using Vyapar</b> and import it into a <b>fresh business</b>. Do not merge two imports.</li>
                <li>Compare against Vyapar&apos;s Party, Stock, Day book and Sale, Purchase and GST reports. The check above does the arithmetic; these show it on the screens you know.</li>
                <li>Compare the cash balance with Vyapar&apos;s <b>Cash in hand</b>; it is derived here. Confirm the loan entries and cash adjustments (their meaning is inferred) with your CA.</li>
                <li>Confirm with your CA that sales with no tax are right as non-GST bills.</li>
                <li><b>Not imported:</b> attachments and images, loyalty points, party display names, billing and shipping addresses on documents, Vyapar users and roles, settings, terms and conditions, payment terms and e-invoice fields. Set up your GSTIN, address and bank in <b>Settings → Business</b>, print options in <b>Settings → Invoice print</b>, and staff in <b>Settings → Team</b>.</li>
              </ul>
            </Card>
          </div>
        )}
      />
    </div>
  )
}
