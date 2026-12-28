import { Suspense } from 'react'
import Link from 'next/link'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { dateRangeFilter } from '@/lib/csv'
import { formatINR } from '@/lib/gst'
import { PageHeader, LinkButton, Card, Table, Th, Td, EmptyState, Badge, PaginationBar, SortableHeader, StatusBadge } from '@/components/ui'
import { ClickableRow } from '@/components/clickable-row'
import { RowActions } from '@/components/row-actions'
import { BulkForm, BulkRowCheckbox, BulkSelectAll, BulkBar } from '@/components/bulk-select'
import { DocumentPreview } from '@/components/document-preview'
import { invoiceWhatsappUrl } from '@/lib/whatsapp'
import { ListToolbar } from '@/components/list-toolbar'
import { InvoiceStatus } from '@prisma/client'
import { NoMatches } from '@/components/no-matches'
import type { Metadata } from 'next'
import { bulkMarkPaidAction } from './actions'

export const metadata: Metadata = { title: 'Invoices — Accountant' }

const PAGE_SIZE = 50

export default async function InvoicesPage(
  props: { searchParams: Promise<{ page?: string; q?: string; from?: string; to?: string; status?: string; sort?: string; dir?: string; preview?: string }> }
) {
  const { page: pageStr, q, status, sort, dir, from, to, preview } = await props.searchParams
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
      include: { party: { select: { name: true, phone: true } } },
    }),
    prisma.invoice.count({ where }),
  ])

  const isOpen = (st: string) => st === 'UNPAID' || st === 'PARTIAL'
  const eligibleIds = invoices.filter((i) => isOpen(i.status)).map((i) => i.id)

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Invoices"
        description="Everything you've billed, GST invoices and non-GST bills, newest first."
        action={<LinkButton href="/invoices/new">New invoice</LinkButton>}
      />

      <Suspense>
        <ListToolbar
          dateRange
          placeholder="Search by number or customer…"
          statusOptions={[
            { value: 'UNPAID', label: 'Unpaid' },
            { value: 'PARTIAL', label: 'Partial' },
            { value: 'PAID', label: 'Paid' },
            { value: 'CANCELLED', label: 'Cancelled' },
          ]}
          count={total}
        >
          <LinkButton
            href={`/api/invoices/csv?${new URLSearchParams({ ...(q ? { q } : {}), ...(statusValue ? { status: statusValue } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}) }).toString()}`}
            variant="secondary"
            size="sm"
          >
            Export CSV
          </LinkButton>
        </ListToolbar>
      </Suspense>

      <BulkForm action={bulkMarkPaidAction} eligibleIds={eligibleIds}>
        <Card>
          {invoices.length === 0 && (q || status || from || to) ? (
            <NoMatches clearHref="/invoices" />
          ) : invoices.length === 0 ? (
            <EmptyState
              title="No invoices yet"
              description="Raise your first GST invoice and it will appear here."
              action={<LinkButton href="/invoices/new">New invoice</LinkButton>}
            />
          ) : (
            <>
              {/* Desktop: bulk action bar + table */}
              <div className="hidden md:block">
                <BulkBar label="Mark as paid (cash)" hint="Records a cash payment for each checked invoice" />
                <Table>
                  <thead>
                    <tr>
                      <Th><BulkSelectAll /></Th>
                      <Th>Number</Th>
                      <SortableHeader label="Date" column="date" sort={sortCol} dir={sortDir} basePath="/invoices" extraParams={{ ...(q && { q }), ...(status && { status }), ...(from && { from }), ...(to && { to }) }} />
                      <Th>Customer</Th>
                      <Th>Tax</Th>
                      <SortableHeader label="Total" column="total" sort={sortCol} dir={sortDir} basePath="/invoices" extraParams={{ ...(q && { q }), ...(status && { status }), ...(from && { from }), ...(to && { to }) }} numeric />
                      <Th numeric>Due</Th>
                      <Th>Status</Th>
                      <Th><span className="sr-only">Actions</span></Th>
                    </tr>
                  </thead>
                  <tbody>
                    {invoices.map((inv) => {
                      const due = Number(inv.total) - Number(inv.amountPaid)
                      return (
                        <ClickableRow key={inv.id} href={`/invoices/${inv.id}`} previewId={inv.id}>
                          <Td>
                            {isOpen(inv.status) ? <BulkRowCheckbox id={inv.id} label={`Select ${inv.number}`} /> : null}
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
                            <StatusBadge status={inv.status} />
                          </Td>
                          <Td>
                            <RowActions
                              label={`Actions for ${inv.number}`}
                              actions={[
                                { label: 'Open', href: `/invoices/${inv.id}` },
                                ...(inv.status !== 'CANCELLED' ? [{ label: 'Edit', href: `/invoices/${inv.id}/edit` }] : []),
                                { label: 'Duplicate', href: `/invoices/new?from=${inv.id}` },
                                ...(isOpen(inv.status) ? [{ label: 'Record payment', href: `/invoices/${inv.id}#record-payment` }] : []),
                                { label: 'PDF', href: `/api/invoices/${inv.id}/pdf`, target: '_blank' },
                                { label: 'WhatsApp', href: invoiceWhatsappUrl(inv, business.name), target: '_blank' },
                              ]}
                            />
                          </Td>
                        </ClickableRow>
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
                        <StatusBadge status={inv.status} />
                      </div>
                    </Link>
                  )
                })}
              </div>
            </>
          )}
          <PaginationBar page={page} pageSize={PAGE_SIZE} total={total} basePath="/invoices" extraParams={{ ...(q && { q }), ...(status && { status }), ...(sort && { sort }), ...(dir && { dir }), ...(from && { from }), ...(to && { to }) }} />
        </Card>
      </BulkForm>
      {preview && <DocumentPreview kind="invoice" businessId={business.id} id={preview} />}
    </div>
  )
}
