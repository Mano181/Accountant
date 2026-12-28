import { Suspense } from 'react'
import Link from 'next/link'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { dateRangeFilter } from '@/lib/csv'
import { statusInfo } from '@/lib/status'
import { ClickableRow } from '@/components/clickable-row'
import { RowActions } from '@/components/row-actions'
import { ListToolbar } from '@/components/list-toolbar'
import { PageHeader, Card, Table, Th, Td, LinkButton, EmptyState, PaginationBar, StatusBadge } from '@/components/ui'
import type { ChallanStatus } from '@prisma/client'
import { NoMatches } from '@/components/no-matches'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Delivery challans — Accountant' }

const PAGE_SIZE = 50
const STATUSES: ChallanStatus[] = ['OPEN', 'BILLED', 'CANCELLED']

export default async function ChallansPage(
  props: { searchParams: Promise<{ page?: string; q?: string; status?: string; from?: string; to?: string }> },
) {
  const { page: pageStr, q, status, from, to } = await props.searchParams
  const page = Math.max(1, parseInt(pageStr ?? '1', 10) || 1)
  const { business } = await requireBusiness()

  const statusValue = STATUSES.find((s) => s === status)
  const where = {
    businessId: business.id,
    ...(statusValue ? { status: statusValue } : {}),
    ...dateRangeFilter(new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) })),
    ...(q ? { OR: [{ number: { contains: q, mode: 'insensitive' as const } }, { party: { name: { contains: q, mode: 'insensitive' as const } } }, { vehicleNo: { contains: q, mode: 'insensitive' as const } }] } : {}),
  }
  const [challans, total] = await Promise.all([
    prisma.deliveryChallan.findMany({
      where,
      include: { party: { select: { name: true } }, invoice: { select: { number: true } }, _count: { select: { lines: true } } },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    prisma.deliveryChallan.count({ where }),
  ])
  const extraParams: Record<string, string> = {}
  if (q) extraParams.q = q
  if (statusValue) extraParams.status = statusValue
  if (from) extraParams.from = from
  if (to) extraParams.to = to

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Delivery challans"
        description="Goods sent to customers before billing. They change no stock and post nothing until you create an invoice from them."
        action={<LinkButton href="/delivery-challans/new">New challan</LinkButton>}
      />
      <Suspense>
        <ListToolbar
          dateRange
          placeholder="Search by number, customer or vehicle…"
          statusOptions={STATUSES.map((s) => ({ value: s, label: statusInfo('challan', s).label }))}
          count={total}
        />
      </Suspense>
      <Card>
        {challans.length === 0 && (q || status || from || to) ? (
          <NoMatches clearHref="/delivery-challans" />
        ) : challans.length === 0 ? (
          <EmptyState
            title="No delivery challans"
            description="Record goods you send before billing, then turn one or several into an invoice."
            action={<LinkButton href="/delivery-challans/new">New challan</LinkButton>}
          />
        ) : (
          <>
            <div className="hidden md:block">
              <Table>
                <thead>
                  <tr><Th>Number</Th><Th>Date</Th><Th>Customer</Th><Th>Vehicle</Th><Th numeric>Items</Th><Th>Status</Th><Th><span className="sr-only">Actions</span></Th></tr>
                </thead>
                <tbody>
                  {challans.map((c) => (
                    <ClickableRow key={c.id} href={`/delivery-challans/${c.id}`}>
                      <Td><Link href={`/delivery-challans/${c.id}`} className="font-medium text-brand hover:underline">{c.number}</Link></Td>
                      <Td>{c.date.toLocaleDateString('en-IN')}</Td>
                      <Td>{c.party.name}</Td>
                      <Td>{c.vehicleNo ?? '—'}</Td>
                      <Td numeric>{c._count.lines}</Td>
                      <Td>
                        <StatusBadge status={c.status} kind="challan" />
                        {c.invoice && <span className="ml-2 text-xs text-muted">{c.invoice.number}</span>}
                      </Td>
                      <Td>
                        <RowActions
                          label={`Actions for ${c.number}`}
                          actions={[
                            { label: 'Open', href: `/delivery-challans/${c.id}` },
                            ...(c.status === 'OPEN' ? [{ label: 'Edit', href: `/delivery-challans/${c.id}/edit` }, { label: 'Create invoice', href: `/invoices/new?challan=${c.id}` }] : []),
                          ]}
                        />
                      </Td>
                    </ClickableRow>
                  ))}
                </tbody>
              </Table>
            </div>
            <div className="divide-y divide-line md:hidden">
              {challans.map((c) => (
                <Link key={c.id} href={`/delivery-challans/${c.id}`} className="block px-4 py-3 hover:bg-canvas">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-medium text-brand">{c.number}</span>
                    <span className="text-xs text-muted">{c.date.toLocaleDateString('en-IN')}</span>
                  </div>
                  <div className="mt-0.5 text-sm text-ink">{c.party.name}</div>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <span className="text-xs text-muted">{c._count.lines} item{c._count.lines === 1 ? '' : 's'}{c.vehicleNo ? ` · ${c.vehicleNo}` : ''}</span>
                    <StatusBadge status={c.status} kind="challan" />
                  </div>
                </Link>
              ))}
            </div>
          </>
        )}
        <PaginationBar page={page} pageSize={PAGE_SIZE} total={total} basePath="/delivery-challans" extraParams={extraParams} />
      </Card>
    </div>
  )
}
