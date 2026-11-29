import { Suspense } from 'react'
import Link from 'next/link'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { dateRangeFilter } from '@/lib/csv'
import { formatINR } from '@/lib/gst'
import { STATUS_TONE, STATUS_LABEL } from '@/lib/invoice-display'
import { PageHeader, LinkButton, Card, Table, Th, Td, EmptyState, Badge, Input, Button, PaginationBar, SortableHeader } from '@/components/ui'
import { SearchBar } from '@/components/search-bar'
import { InvoiceStatus } from '@prisma/client'
import type { Metadata } from 'next'
import { bulkMarkPaidAction } from './actions'

export const metadata: Metadata = { title: 'Invoices — Accountant' }

const PAGE_SIZE = 50

export default async function InvoicesPage(
  props: { searchParams: Promise<{ page?: string; q?: string; from?: string; to?: string; status?: string; sort?: string; dir?: string }> }
) {
  const { page: pageStr, q, status, sort, dir, from, to } = await props.searchParams
  const page = Math.max(1, parseInt(pageStr ?? '1', 10) || 1)
  const { business } = await requireBusiness()

  const statusValue = status && Object.values(InvoiceStatus).includes(status as InvoiceStatus)
    ? status as InvoiceStatus
    : undefined

  const where = {
    businessId: business.id,
    ...dateRangeFilter(new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) })),
    // If a specific status is filtered, show it (including CANCELLED); otherwise hide CANCELLED
    ...(statusValue ? { status: statusValue } : { status: { not: 'CANCELLED' as const } }),
    ...(q && {
      OR: [
        { number: { contains: q, mode: 'insensitive' as const } },
        { party: { name: { contains: q, mode: 'insensitive' as const } } },
      ],
    }),
  }

  const sortDir = dir === 'asc' ? ('asc' as const) : ('desc' as const)
  const sortCol = sort === 'total' ? 'total' : 'date'
  const orderBy = sortCol === 'total'
    ? [{ total: sortDir }]
    : [{ date: sortDir }, { createdAt: sortDir }]

  const [invoices, total] = await Promise.all([
    prisma.invoice.findMany({
      where,
      orderBy,
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: { party: { select: { name: true } } },
    }),
    prisma.invoice.count({ where }),
  ])

  const currentMonth = new Date().toISOString().slice(0, 7)

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Invoices"
        description="Everything you've billed, GST invoices and non-GST bills, newest first."
        action={<LinkButton href="/invoices/new">New invoice</LinkButton>}
      />

      {/* GSTR-1 export */}
      <Card className="p-4">
        <p className="mb-2 text-sm font-medium">
          Download GSTR-1 for a month (non-GST bills are left out of the file)
        </p>
        <form action="/api/reports/gstr1" method="GET" className="flex flex-wrap items-end gap-3">
          <Input
            type="month"
            name="month"
            required
            defaultValue={currentMonth}
            className="w-44"
          />
          <Button type="submit" variant="secondary" size="sm">
            Download CSV
          </Button>
        </form>
      </Card>

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex-1">
          <Suspense>
            <SearchBar
              dateRange
              placeholder="Search by number or customer…"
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
          href={`/api/invoices/csv?${new URLSearchParams({ ...(q ? { q } : {}), ...(statusValue ? { status: statusValue } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}) }).toString()}`}
          variant="secondary"
          size="sm"
        >
          Export CSV
        </LinkButton>
      </div>

      <form action={bulkMarkPaidAction}>
        <Card>
          {invoices.length === 0 ? (
            <EmptyState
              title="No invoices yet"
              description="Raise your first GST invoice and it will appear here."
              action={<LinkButton href="/invoices/new">New invoice</LinkButton>}
            />
          ) : (
            <>
              {/* Desktop: bulk action bar + table */}
              <div className="hidden md:block">
                <div className="flex items-center gap-2 border-b border-line px-3 py-2">
                  <Button type="submit" variant="secondary" size="sm">Mark selected as paid (cash)</Button>
                  <span className="text-xs text-muted">Records a cash payment for each checked invoice</span>
                </div>
                <Table>
                  <thead>
                    <tr>
                      <Th />
                      <Th>Number</Th>
                      <SortableHeader label="Date" column="date" sort={sortCol} dir={sortDir} basePath="/invoices" extraParams={{ ...(q && { q }), ...(status && { status }), ...(from && { from }), ...(to && { to }) }} />
                      <Th>Customer</Th>
                      <Th>Tax</Th>
                      <SortableHeader label="Total" column="total" sort={sortCol} dir={sortDir} basePath="/invoices" extraParams={{ ...(q && { q }), ...(status && { status }), ...(from && { from }), ...(to && { to }) }} numeric />
                      <Th numeric>Due</Th>
                      <Th>Status</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {invoices.map((inv) => {
                      const due = Number(inv.total) - Number(inv.amountPaid)
                      return (
                        <tr key={inv.id} className="hover:bg-canvas">
                          <Td>
                            {(inv.status === 'UNPAID' || inv.status === 'PARTIAL') ? (
                              <input type="checkbox" name="ids" value={inv.id} className="rounded border-line accent-brand" />
                            ) : null}
                          </Td>
                          <Td>
                            <Link href={`/invoices/${inv.id}`} className="font-medium text-brand hover:underline">
                              {inv.number}
                            </Link>
                          </Td>
                          <Td>{inv.date.toLocaleDateString('en-IN')}</Td>
                          <Td>{inv.party?.name ?? 'Walk-in Customer'}</Td>
                          <Td>
                            {!inv.isGst ? (
                              <Badge tone="neutral">Non-GST</Badge>
                            ) : inv.isInterState ? (
                              'IGST'
                            ) : (
                              'CGST+SGST'
                            )}
                          </Td>
                          <Td numeric>₹{formatINR(inv.total)}</Td>
                          <Td numeric className={due > 0 ? 'text-danger' : ''}>
                            {due > 0 ? `₹${formatINR(due)}` : '—'}
                          </Td>
                          <Td>
                            <Badge tone={STATUS_TONE[inv.status]}>
                              {STATUS_LABEL[inv.status]}
                            </Badge>
                          </Td>
                        </tr>
                      )
                    })}
                  </tbody>
                </Table>
              </div>
              {/* Mobile: card list */}
              <div className="md:hidden divide-y divide-line">
                {invoices.map((inv) => {
                  const due = Number(inv.total) - Number(inv.amountPaid)
                  return (
                    <Link key={inv.id} href={`/invoices/${inv.id}`} className="block px-4 py-3 hover:bg-canvas">
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-medium text-brand">{inv.number}</span>
                        <span className="text-xs text-muted">{inv.date.toLocaleDateString('en-IN')}</span>
                      </div>
                      <div className="mt-0.5 text-sm text-ink">{inv.party?.name ?? 'Walk-in Customer'}</div>
                      <div className="mt-1 flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold">₹{formatINR(inv.total)}</span>
                        {due > 0 && <span className="text-xs text-danger">₹{formatINR(due)} due</span>}
                        <Badge tone={STATUS_TONE[inv.status]}>{STATUS_LABEL[inv.status]}</Badge>
                      </div>
                    </Link>
                  )
                })}
              </div>
            </>
          )}
          <PaginationBar page={page} pageSize={PAGE_SIZE} total={total} basePath="/invoices" extraParams={{ ...(q && { q }), ...(status && { status }), ...(sort && { sort }), ...(dir && { dir }), ...(from && { from }), ...(to && { to }) }} />
        </Card>
      </form>
    </div>
  )
}
