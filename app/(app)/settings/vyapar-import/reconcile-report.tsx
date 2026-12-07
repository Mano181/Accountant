'use client'

import { Badge, Button, Card, CardHeader, Table, Td, Th } from '@/components/ui'
import { csvLine } from '@/lib/csv'
import type { CheckReport, CheckRow } from '@/lib/vyapar-history-check'
import { groupReport, MISMATCH_HEADER, mismatchRows } from '@/lib/vyapar-history-view'

const fmt = (v: string | null) => {
  if (v === null) return '—'
  return v.includes('.') ? Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 3 }) : Number(v).toLocaleString('en-IN')
}

const MARK = {
  OK: <span className="text-positive" aria-label="matches">✓</span>,
  DIFF: <span className="text-danger" aria-label="differs">✗</span>,
  INFO: <span className="text-muted" aria-label="to confirm">ℹ</span>,
}

function Row({ r }: { r: CheckRow }) {
  return (
    <>
      <tr>
        <Td>
          {r.label}
          {r.note && <span className="block text-xs text-muted">{r.note}</span>}
        </Td>
        <Td numeric>{fmt(r.expected)}</Td>
        <Td numeric>{fmt(r.actual)}</Td>
        <Td numeric>{r.status === 'INFO' ? '—' : fmt(r.diff)}</Td>
        <Td>{MARK[r.status]}</Td>
      </tr>
      {r.details && r.details.length > 0 && (
        <tr>
          <td colSpan={5} className="bg-canvas p-3">
            <details>
              <summary className="cursor-pointer text-sm">{r.details.length} difference{r.details.length === 1 ? '' : 's'}</summary>
              <ul className="mt-2 grid max-h-64 gap-1 overflow-y-auto text-xs">
                {r.details.map((d) => (
                  <li key={d.ref} className="flex flex-wrap justify-between gap-2">
                    <span>{d.label}</span>
                    <span className="text-muted">Vyapar {fmt(d.expected)}, here {fmt(d.actual)}, difference {fmt(d.diff)}</span>
                  </li>
                ))}
              </ul>
            </details>
          </td>
        </tr>
      )}
    </>
  )
}

function downloadMismatches(report: CheckReport) {
  const csv = [csvLine(MISMATCH_HEADER), ...mismatchRows(report).map(csvLine)].join('\n')
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = 'vyapar-import-mismatches.csv'
  a.click()
  URL.revokeObjectURL(url)
}

export function ReconcileReport({ report }: { report: CheckReport }) {
  const groups = groupReport(report.rows)
  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader title={report.passed ? 'Everything that can be checked matches' : 'Some figures differ from Vyapar'} description="Vyapar's own figures (from the backup file) against what this business now holds." />
        <div className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
          <p className="flex flex-wrap items-center gap-2">
            <Badge tone="positive">{report.ok} match</Badge>
            <Badge tone={report.diff > 0 ? 'danger' : 'neutral'}>{report.diff} differ</Badge>
            <Badge>{report.info} to confirm yourself</Badge>
          </p>
          <Button type="button" variant="secondary" disabled={report.diff === 0} onClick={() => downloadMismatches(report)}>Download mismatches (CSV)</Button>
        </div>
      </Card>

      {groups.map((g) => (
        <Card key={g.area}>
          <CardHeader title={g.area} />
          <Table>
            <thead><tr><Th>Check</Th><Th numeric>Vyapar</Th><Th numeric>This app</Th><Th numeric>Difference</Th><Th><span className="sr-only">Result</span></Th></tr></thead>
            <tbody>{g.rows.map((r) => <Row key={r.key} r={r} />)}</tbody>
          </Table>
        </Card>
      ))}

      <Card>
        <CardHeader title="Differences that are expected" />
        <ul className="grid list-disc gap-2 p-4 pl-8 text-sm text-muted">
          <li><b>Netting links.</b> Where Vyapar settled a sale against a purchase of the same party, both documents stay open here. The party&apos;s net balance is unchanged, so party totals still match.</li>
          <li><b>Loan and cash types are inferred.</b> Vyapar does not say what its loan entries of type 41 and 42, or its cash adjustments, mean. They are booked as a processing fee, a loan increase, capital introduced and drawings. Confirm each with your CA.</li>
          <li><b>Cash is derived, not read.</b> The backup has no current cash figure, so the cash balance here is worked out from the entries. Compare it with Vyapar&apos;s <b>Cash in hand</b> screen and, if it differs, correct it with a cash adjustment. This row is for you to confirm; it is never marked as passed or failed.</li>
          <li><b>Advances were spread.</b> Unused customer and supplier advances were applied to each party&apos;s oldest open bills, so some invoices show as paid here that Vyapar shows as unpaid. Party balances are the same. The status counts and the advance amounts differ for that reason.</li>
          <li><b>Rounding.</b> GST can differ by a rupee in total from line-by-line rounding.</li>
        </ul>
      </Card>
    </div>
  )
}
