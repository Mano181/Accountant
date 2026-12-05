import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { dateRangeFilter } from '@/lib/csv'
import { listSort, dateOrder } from '@/lib/list-sort'
import { formatINR, money } from '@/lib/gst'
import { PageHeader, Card, Table, Th, Td, LinkButton, Badge, EmptyState, PaginationBar, SortableHeader } from '@/components/ui'
import { ListToolbar } from '@/components/list-toolbar'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Money in — Accountant' }

const MODE_LABEL: Record<string, string> = {
  CASH: 'Cash', UPI: 'UPI', BANK: 'Bank', CHEQUE: 'Cheque', OTHER: 'Other',
}

const PAGE_SIZE = 50

export default async function PaymentsPage(
  props: { searchParams: Promise<{ page?: string; q?: string; from?: string; to?: string; sort?: string; dir?: string }> }
) {
  const { page: pageStr, q, from, to, sort, dir } = await props.searchParams
  const page = Math.max(1, parseInt(pageStr ?? '1', 10) || 1)
  const { business } = await requireBusiness()

  const sorted = listSort(sort, dir, ['date','amount'] as const, 'date', 'desc')
  const where = {
    businessId: business.id,
    ...dateRangeFilter(new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) })),
    ...(q ? {
      OR: [
        { party: { name: { contains: q, mode: 'insensitive' as const } } },
        { reference: { contains: q, mode: 'insensitive' as const } },
      ],
    } : {}),
  }

  const [payments, count] = await Promise.all([
    prisma.payment.findMany({
      where,
      orderBy: sorted.col === 'amount' ? [{ amount: sorted.dir }] : dateOrder(sorted.dir),
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true,
        date: true,
        amount: true,
        mode: true,
        writeOff: true,
        reference: true,
        party: { select: { name: true } },
        allocations: {
          select: {
            amount: true,
            invoice: { select: { number: true } },
          },
        },
      },
    }),
    prisma.payment.count({ where }),
  ])

  const total = payments.reduce((s, p) => s + Number(p.amount), 0)

  const sortExtra: Record<string, string> = { ...(q && { q }), ...(from && { from }), ...(to && { to }) }

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Money in"
        description={`${count} records · ₹${formatINR(total)} this page`}
        action={<LinkButton href="/payments/new">Record payment</LinkButton>}
      />

      <ListToolbar dateRange placeholder="Search by customer or reference…" count={count} />

      <Card>
        {payments.length === 0 ? (
          <EmptyState
            title="No payments recorded yet"
            description="Record a payment from a customer and it will appear here."
            action={<LinkButton href="/payments/new">Record payment</LinkButton>}
          />
        ) : (
          <Table>
            <thead>
              <tr>
                <SortableHeader label="Date" column="date" sort={sorted.col} dir={sorted.dir} basePath="/payments" extraParams={sortExtra} />
                <Th>Party</Th>
                <Th>Mode</Th>
                <Th>Reference</Th>
                <Th>Allocated to</Th>
                <SortableHeader label="Amount" column="amount" sort={sorted.col} dir={sorted.dir} basePath="/payments" extraParams={sortExtra} numeric />
              </tr>
            </thead>
            <tbody>
              {payments.map((p) => {
                const allocated = p.allocations.reduce((s, a) => s + Number(a.amount), 0)
                const unallocated = money(p.amount).minus(money(allocated))
                const invoiceNos = p.allocations.map((a) => a.invoice.number).join(', ')

                return (
                  <tr key={p.id} className="hover:bg-canvas">
                    <Td>{p.date.toLocaleDateString('en-IN')}</Td>
                    <Td>{p.party?.name ?? 'Walk-in'}</Td>
                    <Td>{p.writeOff ? <Badge tone="warning">Bad debt written off</Badge> : (MODE_LABEL[p.mode] ?? p.mode)}</Td>
                    <Td>{p.reference ?? '—'}</Td>
                    <Td>
                      {invoiceNos || (
                        <Badge tone="warning">Advance</Badge>
                      )}
                      {unallocated.greaterThan(0) && invoiceNos && (
                        <span className="ml-1 text-xs text-muted">
                          +₹{formatINR(unallocated)} unallocated
                        </span>
                      )}
                    </Td>
                    <Td numeric>₹{formatINR(p.amount)}</Td>
                  </tr>
                )
              })}
            </tbody>
          </Table>
        )}
        <PaginationBar page={page} pageSize={PAGE_SIZE} total={count} basePath="/payments" extraParams={{ ...(q && { q }), ...(from && { from }), ...(to && { to }), ...(sort && { sort }), ...(dir && { dir }) }} />
      </Card>
    </div>
  )
}
