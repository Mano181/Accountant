import { Suspense } from 'react'
import Link from 'next/link'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { dateRangeFilter } from '@/lib/csv'
import { listSort, dateOrder } from '@/lib/list-sort'
import { totalPayable } from '@/lib/balances'
import { formatINR, money } from '@/lib/gst'
import { STATUS_LABEL, STATUS_TONE } from '@/lib/invoice-display'
import { PageHeader, Card, Table, Th, Td, Badge, LinkButton, EmptyState, PaginationBar, SortableHeader } from '@/components/ui'
import { SearchBar } from '@/components/search-bar'
import { InvoiceStatus } from '@prisma/client'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Purchases — Accountant' }

const PAGE_SIZE = 50

export default async function PurchasesPage(
  props: { searchParams: Promise<{ page?: string; q?: string; from?: string; to?: string; status?: string; sort?: string; dir?: string }> }
) {
  const { page: pageStr, q, status, from, to, sort, dir } = await props.searchParams
  const page = Math.max(1, parseInt(pageStr ?? '1', 10) || 1)
  const { business } = await requireBusiness()

  const statusValue = status && Object.values(InvoiceStatus).includes(status as InvoiceStatus)
    ? status as InvoiceStatus
    : undefined

  const sorted = listSort(sort, dir, ['date','total'] as const, 'date', 'desc')
  const where = {
    businessId: business.id,
    ...dateRangeFilter(new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) })),
    ...(statusValue ? { status: statusValue } : { status: { not: 'CANCELLED' as const } }),
    ...(q && {
      OR: [
        { billNo: { contains: q, mode: 'insensitive' as const } },
        { party: { name: { contains: q, mode: 'insensitive' as const } } },
      ],
    }),
  }

  const [purchases, count, totalOwed] = await Promise.all([
    prisma.purchase.findMany({
      where,
      include: { party: { select: { name: true } } },
      orderBy: sorted.col === 'total' ? [{ total: sorted.dir }] : dateOrder(sorted.dir),
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    prisma.purchase.count({ where }),
    totalPayable(business.id),
  ])

  const total = totalOwed

  const sortExtra: Record<string, string> = { ...(q && { q }), ...(status && { status }), ...(from && { from }), ...(to && { to }) }

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Purchases"
        description={`You owe suppliers ₹${formatINR(total)}.`}
        action={<LinkButton href="/purchases/new">New purchase</LinkButton>}
      />

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex-1">
          <Suspense>
            <SearchBar
              dateRange
              placeholder="Search by bill number or supplier…"
              statusOptions={[
                { value: 'UNPAID', label: 'Unpaid' },
                { value: 'PARTIAL', label: 'Partial' },
                { value: 'PAID', label: 'Paid' },
                { value: 'CANCELLED', label: 'Cancelled' },
              ]}
            />
          </Suspense>
        </div>
        <LinkButton
          href={`/api/purchases/csv?${new URLSearchParams({ ...(q ? { q } : {}), ...(status ? { status } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}) }).toString()}`}
          variant="secondary"
          size="sm"
        >
          Export CSV
        </LinkButton>
      </div>

      <Card>
        {purchases.length === 0 ? (
          <EmptyState
            title="No purchases yet"
            description="Record a supplier's bill to add stock and track what you owe."
            action={<LinkButton href="/purchases/new">Record a purchase</LinkButton>}
          />
        ) : (
          <>
            {/* Desktop table */}
            <div className="hidden md:block">
              <Table>
                <thead>
                  <tr>
                    <Th>Bill no.</Th>
                    <SortableHeader label="Date" column="date" sort={sorted.col} dir={sorted.dir} basePath="/purchases" extraParams={sortExtra} />
                    <Th>Supplier</Th>
                    <SortableHeader label="Total" column="total" sort={sorted.col} dir={sorted.dir} basePath="/purchases" extraParams={sortExtra} numeric />
                    <Th numeric>Owed</Th>
                    <Th>Status</Th>
                  </tr>
                </thead>
                <tbody>
                  {purchases.map((p) => {
                    const owed = money(p.total).minus(money(p.amountPaid))
                    return (
                      <tr key={p.id} className="hover:bg-canvas">
                        <Td>
                          <Link href={`/purchases/${p.id}`} className="font-medium text-brand hover:underline">
                            {p.billNo}
                          </Link>
                        </Td>
                        <Td>{p.date.toLocaleDateString('en-IN')}</Td>
                        <Td>{p.party.name}</Td>
                        <Td numeric>₹{formatINR(p.total)}</Td>
                        <Td numeric className={owed.greaterThan(0) ? 'text-danger' : ''}>₹{formatINR(owed)}</Td>
                        <Td><Badge tone={STATUS_TONE[p.status]}>{STATUS_LABEL[p.status]}</Badge></Td>
                      </tr>
                    )
                  })}
                </tbody>
              </Table>
            </div>
            {/* Mobile cards */}
            <div className="md:hidden divide-y divide-line">
              {purchases.map((p) => {
                const owed = money(p.total).minus(money(p.amountPaid))
                return (
                  <Link key={p.id} href={`/purchases/${p.id}`} className="block px-4 py-3 hover:bg-canvas">
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-medium text-brand">{p.billNo}</span>
                      <span className="text-xs text-muted">{p.date.toLocaleDateString('en-IN')}</span>
                    </div>
                    <div className="mt-0.5 text-sm text-ink">{p.party.name}</div>
                    <div className="mt-1 flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold">₹{formatINR(p.total)}</span>
                      {owed.greaterThan(0) && <span className="text-xs text-danger">₹{formatINR(owed)} owed</span>}
                      <Badge tone={STATUS_TONE[p.status]}>{STATUS_LABEL[p.status]}</Badge>
                    </div>
                  </Link>
                )
              })}
            </div>
          </>
        )}
        <PaginationBar page={page} pageSize={PAGE_SIZE} total={count} basePath="/purchases" extraParams={{ ...(q && { q }), ...(status && { status }), ...(from && { from }), ...(to && { to }), ...(sort && { sort }), ...(dir && { dir }) }} />
      </Card>
    </div>
  )
}
