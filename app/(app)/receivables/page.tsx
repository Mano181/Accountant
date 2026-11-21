import Link from 'next/link'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { partyOutstanding, totalReceivable } from '@/lib/balances'
import { formatINR } from '@/lib/gst'
import { PageHeader, Card, Table, Th, Td, Badge, EmptyState } from '@/components/ui'
import { SearchBar } from '@/components/search-bar'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Receivables — Accountant' }

export default async function ReceivablesPage(
  props: { searchParams: Promise<{ q?: string }> }
) {
  const { q } = await props.searchParams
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
    select: { id: true, name: true },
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
    where: { businessId: business.id, status: { notIn: ['PAID', 'CANCELLED'] }, dueDate: { lt: new Date() } },
    _count: { id: true },
  })
  const overdueSet = new Set(overdueParties.map((r) => r.partyId))

  const rows = parties
    .map((p) => ({
      partyId: p.id,
      name: p.name,
      count: openCountMap.get(p.id) ?? 0,
      due: outstandingMap.get(p.id),
      overdue: overdueSet.has(p.id),
    }))
    .filter((r) => r.due && r.due.greaterThan(0))
    .sort((a, b) => b.due!.minus(a.due!).toNumber())

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Receivables"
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
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.partyId} className={row.overdue ? 'bg-danger/5' : 'hover:bg-canvas'}>
                  <Td>
                    <Link href={`/receivables/${row.partyId}`} className="font-medium text-brand hover:underline">
                      {row.name}
                    </Link>
                    {row.overdue && <Badge tone="danger" className="ml-2">Overdue</Badge>}
                  </Td>
                  <Td numeric>{row.count}</Td>
                  <Td numeric className="text-danger">₹{formatINR(row.due!)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  )
}
