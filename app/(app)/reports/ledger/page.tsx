import Link from 'next/link'
import { requireOwnerBusiness } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { accountLedger } from '@/lib/ledger-reports'
import { formatINR } from '@/lib/gst'
import { PageHeader, Card, Table, Th, Td, Select, Button, Field, EmptyState, LinkButton } from '@/components/ui'
import { PrintButton } from '@/components/print-button'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Ledger — Accountant' }

/** Where to open the document behind a ledger line, when there is a page for it. */
const SOURCE_HREF: Record<string, (id: string) => string | null> = {
  INVOICE: (id) => `/invoices/${id}`,
  PURCHASE: (id) => `/purchases/${id}`,
  CREDIT_NOTE: (id) => `/credit-notes/${id}`,
  DEBIT_NOTE: (id) => `/debit-notes/${id}`,
  LOAN: (id) => `/loans/${id}`,
}

export default async function LedgerPage(props: { searchParams: Promise<{ account?: string; party?: string }> }) {
  const { account, party } = await props.searchParams
  const { business } = await requireOwnerBusiness()

  const accounts = await prisma.ledgerAccount.findMany({
    where: { businessId: business.id },
    select: { key: true, name: true, group: true },
    orderBy: [{ group: 'asc' }, { name: 'asc' }],
  })
  const selected = accounts.find((a) => a.key === account)
  const lines = selected ? await accountLedger(business.id, selected.key, party ? { partyId: party } : {}) : []

  // Party names for the Debtors and Creditors lines
  const partyIds = [...new Set(lines.map((l) => l.partyId).filter((p): p is string => !!p))]
  const parties = partyIds.length
    ? await prisma.party.findMany({ where: { businessId: business.id, id: { in: partyIds } }, select: { id: true, name: true } })
    : []
  const partyName = new Map(parties.map((p) => [p.id, p.name]))
  const closing = lines.length ? lines[lines.length - 1].balance : null

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Ledger"
        description="Every entry posted to one account, with a running balance. A positive balance is a debit."
        action={
          selected && lines.length > 0 ? (
            <div className="flex gap-2 print:hidden">
              <LinkButton href={`/api/reports/ledger?account=${encodeURIComponent(selected.key)}${party ? `&party=${party}` : ''}`} variant="secondary">Download CSV</LinkButton>
              <PrintButton />
            </div>
          ) : undefined
        }
      />

      <Card className="p-4 print:hidden">
        <form className="flex flex-wrap items-end gap-3">
          <Field label="Account" htmlFor="account">
            <Select id="account" name="account" defaultValue={selected?.key ?? ''} className="min-w-64">
              <option value="">Choose an account…</option>
              {accounts.map((a) => (
                <option key={a.key} value={a.key}>{a.name}</option>
              ))}
            </Select>
          </Field>
          <Button type="submit">Show</Button>
          <Link href="/reports/trial-balance" className="text-sm text-brand hover:underline">Trial balance</Link>
        </form>
      </Card>

      {!selected ? (
        <Card><EmptyState title="Pick an account" description="Or open one from the trial balance." /></Card>
      ) : lines.length === 0 ? (
        <Card><EmptyState title="No entries" description={`Nothing has been posted to ${selected.name} yet.`} /></Card>
      ) : (
        <Card>
          <Table>
            <thead>
              <tr>
                <Th>Date</Th>
                <Th>Entry</Th>
                <Th>Party</Th>
                <Th numeric>Debit</Th>
                <Th numeric>Credit</Th>
                <Th numeric>Balance</Th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => {
                const href = SOURCE_HREF[l.sourceType]?.(l.sourceId) ?? null
                return (
                  <tr key={i} className="hover:bg-canvas">
                    <Td>{l.date.getUTCFullYear() <= 1970 ? 'Opening' : l.date.toLocaleDateString('en-IN', { timeZone: 'UTC' })}</Td>
                    <Td>{href ? <Link href={href} className="text-brand hover:underline">{l.narration}</Link> : l.narration}</Td>
                    <Td>{l.partyId ? (
                      <Link href={`/reports/ledger?account=${encodeURIComponent(selected.key)}&party=${l.partyId}`} className="text-brand hover:underline">
                        {partyName.get(l.partyId) ?? 'Unknown'}
                      </Link>
                    ) : ''}</Td>
                    <Td numeric>{l.debit.isZero() ? '' : `₹${formatINR(l.debit)}`}</Td>
                    <Td numeric>{l.credit.isZero() ? '' : `₹${formatINR(l.credit)}`}</Td>
                    <Td numeric>{l.balance.isNegative() ? `−₹${formatINR(l.balance.negated())}` : `₹${formatINR(l.balance)}`}</Td>
                  </tr>
                )
              })}
              {closing && (
                <tr className="border-t border-line font-semibold">
                  <Td colSpan={5}>Closing balance{party ? ' for this party' : ''}</Td>
                  <Td numeric>{closing.isNegative() ? `−₹${formatINR(closing.negated())}` : `₹${formatINR(closing)}`}</Td>
                </tr>
              )}
            </tbody>
          </Table>
        </Card>
      )}
    </div>
  )
}
