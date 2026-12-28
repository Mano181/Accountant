import { Suspense } from 'react'
import Link from 'next/link'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { dateRangeFilter } from '@/lib/csv'
import { formatINR } from '@/lib/gst'
import { statusInfo } from '@/lib/status'
import { ClickableRow } from '@/components/clickable-row'
import { RowActions } from '@/components/row-actions'
import { ListToolbar } from '@/components/list-toolbar'
import { PageHeader, Card, Table, Th, Td, LinkButton, EmptyState, PaginationBar, StatusBadge } from '@/components/ui'
import type { OrderStatus } from '@prisma/client'
import { NoMatches } from '@/components/no-matches'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Sale orders — Accountant' }

const PAGE_SIZE = 50
const STATUSES: OrderStatus[] = ['OPEN', 'PARTIAL', 'CLOSED', 'CANCELLED']

export default async function SaleOrdersPage(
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
    ...(q ? { OR: [{ number: { contains: q, mode: 'insensitive' as const } }, { party: { name: { contains: q, mode: 'insensitive' as const } } }] } : {}),
  }
  const [orders, total] = await Promise.all([
    prisma.saleOrder.findMany({
      where,
      include: { party: { select: { name: true } } },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    prisma.saleOrder.count({ where }),
  ])

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Sale orders"
        description="Orders customers have placed. They reserve nothing and post nothing until you raise an invoice against them."
        action={<LinkButton href="/sale-orders/new">New order</LinkButton>}
      />
      <Suspense>
        <ListToolbar
          dateRange
          placeholder="Search by number or customer…"
          statusOptions={STATUSES.map((s) => ({ value: s, label: statusInfo('order', s).label }))} count={total} />
      </Suspense>
      <Card>
        {orders.length === 0 && (q || status || from || to) ? (
          <NoMatches clearHref="/sale-orders" />
        ) : orders.length === 0 ? (
          <EmptyState
            title="No sale orders"
            description="Record what a customer has ordered, then bill it in one go or in parts as you deliver."
            action={<LinkButton href="/sale-orders/new">New order</LinkButton>}
          />
        ) : (
          <Table>
            <thead>
              <tr><Th>Number</Th><Th>Date</Th><Th>Customer</Th><Th>Expected by</Th><Th numeric>Total</Th><Th>Status</Th><Th><span className="sr-only">Actions</span></Th></tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <ClickableRow key={o.id} href={`/sale-orders/${o.id}`}>
                  <Td><Link href={`/sale-orders/${o.id}`} className="font-medium text-brand hover:underline">{o.number}</Link></Td>
                  <Td>{o.date.toLocaleDateString('en-IN', { timeZone: 'UTC' })}</Td>
                  <Td>{o.party.name}</Td>
                  <Td>{o.expectedDate ? o.expectedDate.toLocaleDateString('en-IN', { timeZone: 'UTC' }) : '—'}</Td>
                  <Td numeric>₹{formatINR(o.total)}</Td>
                  <Td><StatusBadge status={o.status} kind="order" /></Td>
                <Td>
                <RowActions
                  label={`Actions for ${o.number}`}
                  actions={[
                    { label: 'Open', href: `/sale-orders/${o.id}` },
                    ...(o.status === 'OPEN' || o.status === 'PARTIAL' ? [{ label: 'Edit', href: `/sale-orders/${o.id}/edit` }, { label: 'Create invoice', href: `/invoices/new?order=${o.id}` }] : []),
                  ]}
                />
              </Td>
            </ClickableRow>
              ))}
            </tbody>
          </Table>
        )}
        <PaginationBar page={page} pageSize={PAGE_SIZE} total={total} basePath="/sale-orders" extraParams={{ ...(q && { q }), ...(status && { status }), ...(from && { from }), ...(to && { to }) }} />
      </Card>
    </div>
  )
}
