import Link from 'next/link'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { partyOutstanding, totalReceivable } from '@/lib/balances'
import { formatINR } from '@/lib/gst'
import { PageHeader, Card, Table, Th, Td, Badge, EmptyState, PaginationBar } from '@/components/ui'
import { whatsappLink } from '@/lib/whatsapp'
import { todayIST } from '@/lib/dates'
import { SearchBar } from '@/components/search-bar'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Customer dues — Accountant' }

export default async function ReceivablesPage(
  props: { searchParams: Promise<{ q?: string; page?: string }> }
) {
  const { q, page: pageStr } = await props.searchParams
  const page = Math.max(1, parseInt(pageStr ?? '1', 10) || 1)
  const { business } = await requireBusiness()

  const [outstandingMap, total] = await Promise.all([
    partyOutstanding(business.id),
    totalReceivable(business.id),
  ])

  // Only customer/both parties with positive outstanding
  const parties = await prisma.party.findMany({
    where: {
      businessId: business.id,
      type: { not: 'SUPPLIER' },
      ...(q ? { name: { contains: q, mode: 'insensitive' } } : {}),
    },
    select: { id: true, name: true, phone: true },
  })

  // Open invoice count per party (for display)
  const openInvoices = await prisma.invoice.groupBy({
    by: ['partyId'],
    where: { businessId: business.id, status: { notIn: ['PAID', 'CANCELLED'] } },
    _count: { id: true },
  })
  const openCountMap = new Map(openInvoices.map((r) => [r.partyId, r._count.id]))

  // Parties with at least one overdue invoice
  const overdueParties = await prisma.invoice.groupBy({
    by: ['partyId'],
    where: { businessId: business.id, status: { notIn: ['PAID', 'CANCELLED'] }, dueDate: { lt: todayIST() } },
    _count: { id: true },
  })
  const overdueSet = new Set(overdueParties.map((r) => r.partyId))

  const rows = parties
    .map((p) => ({
      partyId: p.id,
      name: p.name,
      phone: p.phone,
      count: openCountMap.get(p.id) ?? 0,
      due: outstandingMap.get(p.id),
      overdue: overdueSet.has(p.id),
    }))
    .filter((r) => r.due && r.due.greaterThan(0))
    .sort((a, b) => b.due!.minus(a.due!).toNumber())

  const PAGE_SIZE = 50
  const pageRows = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Customer dues"
        description={`Customers owe you ₹${formatINR(total)}.`}
      />

      <SearchBar placeholder="Search customers…" />

      <Card>
        {rows.length === 0 ? (
          <EmptyState
            title={q ? 'No customers match your search.' : 'Nothing to collect'}
            description={q ? undefined : 'Every customer balance is zero.'}
          />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Customer</Th>
                <Th numeric>Open invoices</Th>
                <Th numeric>Outstanding</Th>
                <Th><span className="sr-only">Reminder</span></Th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((row) => (
                <tr key={row.partyId} className={row.overdue ? 'bg-danger/5' : 'hover:bg-canvas'}>
                  <Td>
                    <Link href={`/receivables/${row.partyId}`} className="font-medium text-brand hover:underline">
                      {row.name}
                    </Link>
                    {row.overdue && <Badge tone="danger" className="ml-2">Overdue</Badge>}
                  </Td>
                  <Td numeric>{row.count}</Td>
                  <Td numeric className="text-danger">₹{formatINR(row.due!)}</Td>
                  <Td>
                    <a
                      href={whatsappLink(
                        row.phone,
                        `Hello ${row.name}, a gentle reminder from ${business.name}: ₹${formatINR(row.due!)} is pending${row.overdue ? ' and overdue' : ''}. Please pay when you can. Thank you.`,
                      )}
                      target="_blank"
                      rel="noreferrer"
                      className="text-sm text-brand hover:underline"
                      aria-label={`Send ${row.name} a WhatsApp reminder`}
                    >
                      Remind
                    </a>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        <PaginationBar page={page} pageSize={PAGE_SIZE} total={rows.length} basePath="/receivables" extraParams={q ? { q } : undefined} />
      </Card>
    </div>
  )
}
