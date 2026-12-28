import Link from 'next/link'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { formatINR } from '@/lib/gst'
import { PageHeader, LinkButton, Card, Table, Th, Td, EmptyState, PaginationBar, StatusBadge } from '@/components/ui'
import { ClickableRow } from '@/components/clickable-row'
import { RowActions } from '@/components/row-actions'
import { ListToolbar } from '@/components/list-toolbar'
import { DebitNoteStatus } from '@prisma/client'
import { NoMatches } from '@/components/no-matches'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Purchase returns — Accountant' }

const PAGE_SIZE = 50

const STATUS_OPTIONS = [
  { value: 'ISSUED', label: 'Issued' },
  { value: 'PARTIAL', label: 'Partial' },
  { value: 'APPLIED', label: 'Applied' },
]

export default async function DebitNotesPage(
  props: { searchParams: Promise<{ page?: string; q?: string; status?: string }> }
) {
  const { page: pageStr, q, status } = await props.searchParams
  const page = Math.max(1, parseInt(pageStr ?? '1', 10) || 1)
  const { business } = await requireBusiness()

  const where = {
    businessId: business.id,
    ...(status && Object.keys(DebitNoteStatus).includes(status)
      ? { status: status as DebitNoteStatus }
      : {}),
    ...(q
      ? {
          OR: [
            { number: { contains: q, mode: 'insensitive' as const } },
            { party: { name: { contains: q, mode: 'insensitive' as const } } },
          ],
        }
      : {}),
  }

  const [debitNotes, total] = await Promise.all([
    prisma.debitNote.findMany({
      where,
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: { party: { select: { name: true } } },
    }),
    prisma.debitNote.count({ where }),
  ])

  const extraParams: Record<string, string> = {}
  if (q) extraParams.q = q
  if (status) extraParams.status = status

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Purchase returns"
        description="Purchase returns — reduce the amount you owe a supplier."
        action={<LinkButton href="/debit-notes/new">New debit note</LinkButton>}
      />

      <ListToolbar placeholder="Search by number or supplier…" statusOptions={STATUS_OPTIONS} count={total} />

      <Card>
        {debitNotes.length === 0 && (q || status) ? (
          <NoMatches clearHref="/debit-notes" />
        ) : debitNotes.length === 0 ? (
          <EmptyState
            title="No debit notes yet"
            description="Issue a debit note when you return goods to a supplier."
            action={<LinkButton href="/debit-notes/new">New debit note</LinkButton>}
          />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Number</Th>
                <Th>Date</Th>
                <Th>Supplier</Th>
                <Th>Reason</Th>
                <Th numeric>Total</Th>
                <Th>Status</Th>
              <Th><span className="sr-only">Actions</span></Th></tr>
            </thead>
            <tbody>
              {debitNotes.map((dn) => (
                <ClickableRow key={dn.id} href={`/debit-notes/${dn.id}`}>
                  <Td>
                    <Link href={`/debit-notes/${dn.id}`} className="font-medium text-brand hover:underline">
                      {dn.number}
                    </Link>
                  </Td>
                  <Td>{dn.date.toLocaleDateString('en-IN')}</Td>
                  <Td>{dn.party.name}</Td>
                  <Td className="max-w-xs truncate">{dn.reason ?? '—'}</Td>
                  <Td numeric>₹{formatINR(dn.total)}</Td>
                  <Td>
                    <StatusBadge status={dn.status} kind="note" />
                  </Td>
                <Td>
                <RowActions
                  label={`Actions for ${dn.number}`}
                  actions={[
                    { label: 'Open', href: `/debit-notes/${dn.id}` },
                    { label: 'Edit', href: `/debit-notes/${dn.id}/edit` },
                  ]}
                />
              </Td>
            </ClickableRow>
              ))}
            </tbody>
          </Table>
        )}
        <PaginationBar page={page} pageSize={PAGE_SIZE} total={total} basePath="/debit-notes" extraParams={extraParams} />
      </Card>
    </div>
  )
}
