import Link from 'next/link'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { supplierOutstanding, totalPayable } from '@/lib/balances'
import { formatINR } from '@/lib/gst'
import { PageHeader, Card, Table, Th, Td, Badge, EmptyState, PaginationBar } from '@/components/ui'
import { ListToolbar } from '@/components/list-toolbar'
import { ClickableRow } from '@/components/clickable-row'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Supplier dues — Accountant' }

export default async function PayablesPage(
  props: { searchParams: Promise<{ q?: string; page?: string }> }
) {
  const { q, page: pageStr } = await props.searchParams
  const page = Math.max(1, parseInt(pageStr ?? '1', 10) || 1)
  const { business } = await requireBusiness()

  const [outstandingMap, total] = await Promise.all([
    supplierOutstanding(business.id),
    totalPayable(business.id),
  ])

  const parties = await prisma.party.findMany({
    where: {
      businessId: business.id,
      type: { not: 'CUSTOMER' },
      ...(q ? { name: { contains: q, mode: 'insensitive' } } : {}),
    },
    select: { id: true, name: true },
  })

  const openPurchases = await prisma.purchase.groupBy({
    by: ['partyId'],
    where: { businessId: business.id, status: { notIn: ['PAID', 'CANCELLED'] } },
    _count: { id: true },
  })
  const openCountMap = new Map(openPurchases.map((r) => [r.partyId, r._count.id]))

  const overduePurchases = await prisma.purchase.groupBy({
    by: ['partyId'],
    where: { businessId: business.id, status: { notIn: ['PAID', 'CANCELLED'] }, dueDate: { lt: new Date() } },
    _count: { id: true },
  })
  const overdueSet = new Set(overduePurchases.map((r) => r.partyId))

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

  const PAGE_SIZE = 50
  const pageRows = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Supplier dues"
        description={`You owe suppliers ₹${formatINR(total)}.`}
      />

      <ListToolbar placeholder="Search suppliers…" count={rows.length} />

      <Card>
        {rows.length === 0 ? (
          <EmptyState
            title={q ? 'No suppliers match your search.' : 'Nothing to pay'}
            description={q ? undefined : 'Every supplier balance is zero.'}
          />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Supplier</Th>
                <Th numeric>Open bills</Th>
                <Th numeric>Outstanding</Th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((row) => (
                <ClickableRow key={row.partyId} href={`/payables/${row.partyId}`} className={row.overdue ? 'bg-danger/5' : undefined}>
                  <Td>
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <Link href={`/payables/${row.partyId}`} className="font-medium text-brand hover:underline">
                        {row.name}
                      </Link>
                      {row.overdue && <Badge tone="danger">Overdue</Badge>}
                    </span>
                  </Td>
                  <Td numeric>{row.count}</Td>
                  <Td numeric className="text-danger">₹{formatINR(row.due!)}</Td>
                </ClickableRow>
              ))}
            </tbody>
          </Table>
        )}
        <PaginationBar page={page} pageSize={PAGE_SIZE} total={rows.length} basePath="/payables" extraParams={q ? { q } : undefined} />
      </Card>
    </div>
  )
}
