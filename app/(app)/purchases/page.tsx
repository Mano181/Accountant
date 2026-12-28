import { Suspense } from 'react'
import Link from 'next/link'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { dateRangeFilter } from '@/lib/csv'
import { listSort, dateOrder } from '@/lib/list-sort'
import { totalPayable } from '@/lib/balances'
import { formatINR, money } from '@/lib/gst'
import { PageHeader, Card, Table, Th, Td, LinkButton, EmptyState, PaginationBar, SortableHeader, StatusBadge } from '@/components/ui'
import { ClickableRow } from '@/components/clickable-row'
import { RowActions } from '@/components/row-actions'
import { BulkForm, BulkRowCheckbox, BulkSelectAll, BulkBar } from '@/components/bulk-select'
import { DocumentPreview } from '@/components/document-preview'
import { bulkMarkPurchasesPaidAction } from './actions'
import { ListToolbar } from '@/components/list-toolbar'
import { InvoiceStatus } from '@prisma/client'
import { NoMatches } from '@/components/no-matches'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Purchases — Accountant' }

const PAGE_SIZE = 50

export default async function PurchasesPage(
  props: { searchParams: Promise<{ page?: string; q?: string; from?: string; to?: string; status?: string; sort?: string; dir?: string; preview?: string }> }
) {
  const { page: pageStr, q, status, from, to, sort, dir, preview } = await props.searchParams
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
  const isOpen = (st: string) => st === 'UNPAID' || st === 'PARTIAL'
  const eligibleIds = purchases.filter((p) => isOpen(p.status)).map((p) => p.id)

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
            <ListToolbar
              dateRange
              placeholder="Search by bill number or supplier…"
              statusOptions={[
                { value: 'UNPAID', label: 'Unpaid' },
                { value: 'PARTIAL', label: 'Partial' },
                { value: 'PAID', label: 'Paid' },
                { value: 'CANCELLED', label: 'Cancelled' },
              ]} count={count} />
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

      <BulkForm action={bulkMarkPurchasesPaidAction} eligibleIds={eligibleIds}>
      <Card>
        {purchases.length === 0 && (q || status || from || to) ? (
          <NoMatches clearHref="/purchases" />
        ) : purchases.length === 0 ? (
          <EmptyState
            title="No purchases yet"
            description="Record a supplier's bill to add stock and track what you owe."
            action={<LinkButton href="/purchases/new">Record a purchase</LinkButton>}
          />
        ) : (
          <>
            {/* Desktop table */}
            <div className="hidden md:block">
              <BulkBar label="Mark as paid (cash)" hint="Records a cash payment for each checked bill" />
              <Table>
                <thead>
                  <tr>
                    <Th><BulkSelectAll /></Th>
                    <Th>Bill no.</Th>
                    <SortableHeader label="Date" column="date" sort={sorted.col} dir={sorted.dir} basePath="/purchases" extraParams={sortExtra} />
                    <Th>Supplier</Th>
                    <SortableHeader label="Total" column="total" sort={sorted.col} dir={sorted.dir} basePath="/purchases" extraParams={sortExtra} numeric />
                    <Th numeric>Owed</Th>
                    <Th>Status</Th>
                    <Th><span className="sr-only">Actions</span></Th>
                  </tr>
                </thead>
                <tbody>
                  {purchases.map((p) => {
                    const owed = money(p.total).minus(money(p.amountPaid))
                    return (
                      <ClickableRow key={p.id} href={`/purchases/${p.id}`} previewId={p.id}>
                        <Td>
                          {isOpen(p.status) ? <BulkRowCheckbox id={p.id} label={`Select bill ${p.billNo}`} /> : null}
                        </Td>
                        <Td>
                          <Link href={`/purchases/${p.id}`} className="font-medium text-brand hover:underline">
                            {p.billNo}
                          </Link>
                        </Td>
                        <Td>{p.date.toLocaleDateString('en-IN')}</Td>
                        <Td>{p.party.name}</Td>
                        <Td numeric>₹{formatINR(p.total)}</Td>
                        <Td numeric className={owed.greaterThan(0) ? 'text-danger' : ''}>₹{formatINR(owed)}</Td>
                        <Td><StatusBadge status={p.status} /></Td>
                        <Td>
                          <RowActions
                            label={`Actions for bill ${p.billNo}`}
                            actions={[
                              { label: 'Open', href: `/purchases/${p.id}` },
                              ...(p.status !== 'CANCELLED' ? [{ label: 'Edit', href: `/purchases/${p.id}/edit` }] : []),
                              { label: 'Duplicate', href: `/purchases/new?from=${p.id}` },
                              ...(isOpen(p.status) ? [{ label: 'Record payment', href: `/purchases/${p.id}#record-payment` }] : []),
                            ]}
                          />
                        </Td>
                      </ClickableRow>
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
                      <StatusBadge status={p.status} />
                    </div>
                  </Link>
                )
              })}
            </div>
          </>
        )}
        <PaginationBar page={page} pageSize={PAGE_SIZE} total={count} basePath="/purchases" extraParams={{ ...(q && { q }), ...(status && { status }), ...(from && { from }), ...(to && { to }), ...(sort && { sort }), ...(dir && { dir }) }} />
      </Card>
      </BulkForm>
      {preview && <DocumentPreview kind="purchase" businessId={business.id} id={preview} />}
    </div>
  )
}
