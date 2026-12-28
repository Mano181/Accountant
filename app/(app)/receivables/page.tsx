import Link from 'next/link'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { partyOutstanding, totalReceivable } from '@/lib/balances'
import { formatINR } from '@/lib/gst'
import { PageHeader, Card, Table, Th, Td, Badge, EmptyState, PaginationBar } from '@/components/ui'
import { whatsappLink } from '@/lib/whatsapp'
import { todayIST } from '@/lib/dates'
import { ListToolbar } from '@/components/list-toolbar'
import { ClickableRow } from '@/components/clickable-row'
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

  // Customers (or both) who owe money, biggest first. Only id/name/phone are loaded here;
  // the invoice counts below run for the visible page only.
  const dueIds = [...outstandingMap.entries()].filter(([, d]) => d.greaterThan(0)).map(([id]) => id)
  const parties = await prisma.party.findMany({
    where: {
      businessId: business.id,
      type: { not: 'SUPPLIER' },
      id: { in: dueIds },
      ...(q ? { name: { contains: q, mode: 'insensitive' } } : {}),
    },
    select: { id: true, name: true, phone: true },
  })

  const PAGE_SIZE = 50
  const sortedParties = parties.sort((a, b) => outstandingMap.get(b.id)!.minus(outstandingMap.get(a.id)!).toNumber())
  const pageParties = sortedParties.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
  const pageIds = pageParties.map((p) => p.id)

  const [openInvoices, overdueParties] = await Promise.all([
    prisma.invoice.groupBy({
      by: ['partyId'],
      where: { businessId: business.id, partyId: { in: pageIds }, status: { notIn: ['PAID', 'CANCELLED'] } },
      _count: { id: true },
    }),
    prisma.invoice.groupBy({
      by: ['partyId'],
      where: { businessId: business.id, partyId: { in: pageIds }, status: { notIn: ['PAID', 'CANCELLED'] }, dueDate: { lt: todayIST() } },
      _count: { id: true },
    }),
  ])
  const openCountMap = new Map(openInvoices.map((r) => [r.partyId, r._count.id]))
  const overdueSet = new Set(overdueParties.map((r) => r.partyId))

  const rows = sortedParties
  const pageRows = pageParties.map((p) => ({
    partyId: p.id,
    name: p.name,
    phone: p.phone,
    count: openCountMap.get(p.id) ?? 0,
    due: outstandingMap.get(p.id),
    overdue: overdueSet.has(p.id),
  }))

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Customer dues"
        description={`Customers owe you ₹${formatINR(total)}.`}
      />

      <ListToolbar placeholder="Search customers…" count={rows.length} />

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
                <Th numeric className="hidden sm:table-cell">Open invoices</Th>
                <Th numeric>Outstanding</Th>
                <Th><span className="sr-only">Reminder</span></Th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((row) => (
                <ClickableRow key={row.partyId} href={`/receivables/${row.partyId}`} className={row.overdue ? 'bg-danger/5' : undefined}>
                  <Td>
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <Link href={`/receivables/${row.partyId}`} className="font-medium text-brand hover:underline">
                        {row.name}
                      </Link>
                      {row.overdue && <Badge tone="danger">Overdue</Badge>}
                    </span>
                  </Td>
                  <Td numeric className="hidden sm:table-cell">{row.count}</Td>
                  <Td numeric className="text-danger">₹{formatINR(row.due!)}</Td>
                  <Td>
                    <a
                      href={whatsappLink(
                        row.phone,
                        `Hello ${row.name}, a gentle reminder from ${business.name}: ₹${formatINR(row.due!)} is pending${row.overdue ? ' and overdue' : ''}. Please pay when you can. Thank you.`,
                      )}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-h-11 items-center text-sm text-brand hover:underline sm:min-h-0"
                      aria-label={`Send ${row.name} a WhatsApp reminder`}
                    >
                      Remind
                    </a>
                  </Td>
                </ClickableRow>
              ))}
            </tbody>
          </Table>
        )}
        <PaginationBar page={page} pageSize={PAGE_SIZE} total={rows.length} basePath="/receivables" extraParams={q ? { q } : undefined} />
      </Card>
    </div>
  )
}
