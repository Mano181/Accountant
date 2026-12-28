import Link from 'next/link'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { formatINR } from '@/lib/gst'
import { PageHeader, LinkButton, Card, Table, Th, Td, EmptyState, PaginationBar, StatusBadge } from '@/components/ui'
import { ClickableRow } from '@/components/clickable-row'
import { RowActions } from '@/components/row-actions'
import { ListToolbar } from '@/components/list-toolbar'
import { CreditNoteStatus } from '@prisma/client'
import { NoMatches } from '@/components/no-matches'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Sales returns — Accountant' }

const PAGE_SIZE = 50

const STATUS_OPTIONS = [
  { value: 'ISSUED', label: 'Issued' },
  { value: 'PARTIAL', label: 'Partial' },
  { value: 'APPLIED', label: 'Applied' },
]

export default async function CreditNotesPage(
  props: { searchParams: Promise<{ page?: string; q?: string; status?: string }> }
) {
  const { page: pageStr, q, status } = await props.searchParams
  const page = Math.max(1, parseInt(pageStr ?? '1', 10) || 1)
  const { business } = await requireBusiness()

  const where = {
    businessId: business.id,
    ...(status && Object.keys(CreditNoteStatus).includes(status)
      ? { status: status as CreditNoteStatus }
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

  const [creditNotes, total] = await Promise.all([
    prisma.creditNote.findMany({
      where,
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: { party: { select: { name: true } } },
    }),
    prisma.creditNote.count({ where }),
  ])

  const extraParams: Record<string, string> = {}
  if (q) extraParams.q = q
  if (status) extraParams.status = status

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Sales returns"
        description="Sales returns — reduce the amount a customer owes you."
        action={<LinkButton href="/credit-notes/new">New credit note</LinkButton>}
      />

      <ListToolbar placeholder="Search by number or customer…" statusOptions={STATUS_OPTIONS} count={total} />

      <Card>
        {creditNotes.length === 0 && (q || status) ? (
          <NoMatches clearHref="/credit-notes" />
        ) : creditNotes.length === 0 ? (
          <EmptyState
            title="No credit notes yet"
            description="Issue a credit note when a customer returns goods."
            action={<LinkButton href="/credit-notes/new">New credit note</LinkButton>}
          />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Number</Th>
                <Th>Date</Th>
                <Th>Customer</Th>
                <Th>Reason</Th>
                <Th numeric>Total</Th>
                <Th>Status</Th>
              <Th><span className="sr-only">Actions</span></Th></tr>
            </thead>
            <tbody>
              {creditNotes.map((cn) => (
                <ClickableRow key={cn.id} href={`/credit-notes/${cn.id}`}>
                  <Td>
                    <Link href={`/credit-notes/${cn.id}`} className="font-medium text-brand hover:underline">
                      {cn.number}
                    </Link>
                  </Td>
                  <Td>{cn.date.toLocaleDateString('en-IN')}</Td>
                  <Td>{cn.party.name}</Td>
                  <Td className="max-w-xs truncate">{cn.reason ?? '—'}</Td>
                  <Td numeric>₹{formatINR(cn.total)}</Td>
                  <Td>
                    <StatusBadge status={cn.status} kind="note" />
                  </Td>
                <Td>
                <RowActions
                  label={`Actions for ${cn.number}`}
                  actions={[
                    { label: 'Open', href: `/credit-notes/${cn.id}` },
                    { label: 'Edit', href: `/credit-notes/${cn.id}/edit` },
                  ]}
                />
              </Td>
            </ClickableRow>
              ))}
            </tbody>
          </Table>
        )}
        <PaginationBar page={page} pageSize={PAGE_SIZE} total={total} basePath="/credit-notes" extraParams={extraParams} />
      </Card>
    </div>
  )
}
