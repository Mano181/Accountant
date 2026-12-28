import { Suspense } from 'react'
import Link from 'next/link'
import Decimal from 'decimal.js'
import { requireOwnerBusiness } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { dateRangeFilter } from '@/lib/csv'
import { formatINR } from '@/lib/gst'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { ListToolbar } from '@/components/list-toolbar'
import { PageHeader, Card, Table, Th, Td, Badge, LinkButton, EmptyState, PaginationBar } from '@/components/ui'
import { deleteVoucherAction } from './actions'
import { NoMatches } from '@/components/no-matches'
import type { Metadata } from 'next'
import type { VoucherKind } from '@prisma/client'

export const metadata: Metadata = { title: 'Other entries — Accountant' }

const PAGE_SIZE = 50
const KIND_LABEL: Record<VoucherKind, string> = {
  CAPITAL_IN: 'Capital introduced',
  DRAWINGS: 'Drawings',
  OTHER_INCOME: 'Other income',
  JOURNAL: 'Journal',
  DEPRECIATION: 'Depreciation',
}

export default async function VouchersPage(
  props: { searchParams: Promise<{ page?: string; q?: string; status?: string; from?: string; to?: string }> },
) {
  const { page: pageStr, q, status, from, to } = await props.searchParams
  const page = Math.max(1, parseInt(pageStr ?? '1', 10) || 1)
  const { business } = await requireOwnerBusiness()

  const kind = (Object.keys(KIND_LABEL) as VoucherKind[]).find((k) => k === status)
  const where = {
    businessId: business.id,
    ...(kind ? { kind } : {}),
    ...dateRangeFilter(new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) })),
    ...(q ? { OR: [{ narration: { contains: q, mode: 'insensitive' as const } }, { category: { contains: q, mode: 'insensitive' as const } }] } : {}),
  }
  const [vouchers, total] = await Promise.all([
    prisma.voucher.findMany({ where, include: { lines: true }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE }),
    prisma.voucher.count({ where }),
  ])

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Other entries"
        description="Money you put in or take out, income that is not a sale, and journal entries for your accountant."
        action={<LinkButton href="/vouchers/new">New entry</LinkButton>}
      />
      <Suspense>
        <ListToolbar
          dateRange
          statusAsSelect
          count={total}
          allLabel="All kinds"
          placeholder="Search notes…"
          statusOptions={(Object.keys(KIND_LABEL) as VoucherKind[]).map((k) => ({ value: k, label: KIND_LABEL[k] }))}
        />
      </Suspense>
      <Card>
        {vouchers.length === 0 && (q || status || from || to) ? (
          <NoMatches clearHref="/vouchers" />
        ) : vouchers.length === 0 ? (
          <EmptyState title="No entries" description="Record capital you put in, drawings, other income or a journal entry." action={<LinkButton href="/vouchers/new">New entry</LinkButton>} />
        ) : (
          <Table>
            <thead>
              <tr><Th>Date</Th><Th>Kind</Th><Th>Details</Th><Th numeric>Amount</Th><Th><span className="sr-only">Actions</span></Th></tr>
            </thead>
            <tbody>
              {vouchers.map((v) => {
                const amount = v.kind === 'JOURNAL' ? v.lines.reduce((t, l) => t.plus(l.debit.toString()), new Decimal(0)) : new Decimal((v.amount ?? 0).toString())
                return (
                  <tr key={v.id} className="hover:bg-canvas">
                    <Td>{v.date.toLocaleDateString('en-IN', { timeZone: 'UTC' })}</Td>
                    <Td><Badge tone="neutral">{KIND_LABEL[v.kind]}</Badge></Td>
                    <Td>{[v.category, v.narration].filter(Boolean).join(' · ') || '—'}</Td>
                    <Td numeric>₹{formatINR(amount)}</Td>
                    <Td>
                      <ConfirmDeleteButton
                        action={deleteVoucherAction}
                        hiddenFields={{ voucherId: v.id }}
                        triggerLabel="Delete"
                        triggerVariant="ghost"
                        title="Delete this entry?"
                        description="The books go back to how they were before it."
                        confirmLabel="Delete entry"
                      />
                    </Td>
                  </tr>
                )
              })}
            </tbody>
          </Table>
        )}
        <PaginationBar page={page} pageSize={PAGE_SIZE} total={total} basePath="/vouchers" extraParams={{ ...(q && { q }), ...(status && { status }), ...(from && { from }), ...(to && { to }) }} />
      </Card>
      <p className="text-sm text-muted">
        Need to see where an entry landed? Open the <Link href="/reports/ledger" className="text-brand hover:underline">ledger</Link> or the <Link href="/reports/trial-balance" className="text-brand hover:underline">trial balance</Link>.
      </p>
    </div>
  )
}
