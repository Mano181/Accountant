import { Suspense } from 'react'
import Link from 'next/link'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { dateRangeFilter } from '@/lib/csv'
import { formatINR } from '@/lib/gst'
import { ORDER_STATUS_LABEL, ORDER_STATUS_TONE } from '@/lib/orders'
import { SearchBar } from '@/components/search-bar'
import { PageHeader, Card, Table, Th, Td, Badge, LinkButton, EmptyState, PaginationBar } from '@/components/ui'
import type { OrderStatus } from '@prisma/client'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Purchase orders — Accountant' }

const PAGE_SIZE = 50
const STATUSES: OrderStatus[] = ['OPEN', 'PARTIAL', 'CLOSED', 'CANCELLED']

export default async function PurchaseOrdersPage(
  props: { searchParams: Promise<{ page?: string; q?: string; status?: string; from?: string; to?: string }> },
) {
  const { page: pageStr, q, status, from, to } = await props.searchParams
  const page = Math.max(1, parseInt(pageStr ?? '1', 10) || 1)
  const { business, role } = await requireBusiness()
  // Staff never see cost prices, and what you pay a supplier is a cost
  const rupee = (v: Parameters<typeof formatINR>[0]) => (role === 'STAFF' ? '—' : `₹${formatINR(v)}`)

  const statusValue = STATUSES.find((s) => s === status)
  const where = {
    businessId: business.id,
    ...(statusValue ? { status: statusValue } : {}),
    ...dateRangeFilter(new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) })),
    ...(q ? { OR: [{ number: { contains: q, mode: 'insensitive' as const } }, { party: { name: { contains: q, mode: 'insensitive' as const } } }] } : {}),
  }
  const [orders, total] = await Promise.all([
    prisma.purchaseOrder.findMany({
      where,
      include: { party: { select: { name: true } } },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    prisma.purchaseOrder.count({ where }),
  ])

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Purchase orders"
        description="Goods you have ordered from suppliers. Nothing is added to stock or the books until you record the supplier's bill against the order."
        action={<LinkButton href="/purchase-orders/new">New order</LinkButton>}
      />
      <Suspense>
        <SearchBar
          dateRange
          placeholder="Search by number or supplier…"
          statusOptions={STATUSES.map((s) => ({ value: s, label: ORDER_STATUS_LABEL[s] }))}
        />
      </Suspense>
      <Card>
        {orders.length === 0 ? (
          <EmptyState
            title="No purchase orders"
            description="Record what you have ordered, then record the supplier's bill when the goods arrive, in one go or in parts."
            action={<LinkButton href="/purchase-orders/new">New order</LinkButton>}
          />
        ) : (
          <Table>
            <thead>
              <tr><Th>Number</Th><Th>Date</Th><Th>Supplier</Th><Th>Expected by</Th><Th numeric>Total</Th><Th>Status</Th></tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.id} className="hover:bg-canvas">
                  <Td><Link href={`/purchase-orders/${o.id}`} className="font-medium text-brand hover:underline">{o.number}</Link></Td>
                  <Td>{o.date.toLocaleDateString('en-IN', { timeZone: 'UTC' })}</Td>
                  <Td>{o.party.name}</Td>
                  <Td>{o.expectedDate ? o.expectedDate.toLocaleDateString('en-IN', { timeZone: 'UTC' }) : '—'}</Td>
                  <Td numeric>{rupee(o.total)}</Td>
                  <Td><Badge tone={ORDER_STATUS_TONE[o.status]}>{ORDER_STATUS_LABEL[o.status]}</Badge></Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        <PaginationBar page={page} pageSize={PAGE_SIZE} total={total} basePath="/purchase-orders" extraParams={{ ...(q && { q }), ...(status && { status }), ...(from && { from }), ...(to && { to }) }} />
      </Card>
    </div>
  )
}
