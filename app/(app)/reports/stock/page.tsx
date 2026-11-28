import Link from 'next/link'
import { requireOwnerBusiness } from '@/lib/roles'
import { prisma } from '@/lib/db'
import type { Prisma } from '@prisma/client'
import { formatINR } from '@/lib/gst'
import { PageHeader, Card, Table, Th, Td, Badge, PaginationBar, EmptyState } from '@/components/ui'
import { SearchBar } from '@/components/search-bar'
import { Suspense } from 'react'
import Decimal from 'decimal.js'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Stock summary — Accountant' }
const PAGE_SIZE = 100

export default async function StockReportPage(props: { searchParams: Promise<{ q?: string; page?: string; show?: string }> }) {
  const { q, page: pageStr, show } = await props.searchParams
  const page = Math.max(1, parseInt(pageStr ?? '1', 10) || 1)
  const { business } = await requireOwnerBusiness()

  const where: Prisma.ItemWhereInput = {
    businessId: business.id,
    ...(q ? { name: { contains: q, mode: 'insensitive' } } : {}),
    ...(show === 'negative' ? { stockQty: { lt: 0 } } : show === 'instock' ? { stockQty: { gt: 0 } } : {}),
  }
  const [items, total, totals] = await Promise.all([
    prisma.item.findMany({ where, orderBy: [{ stockValue: 'desc' }, { name: 'asc' }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE }),
    prisma.item.count({ where }),
    prisma.item.aggregate({ where: { businessId: business.id }, _sum: { stockValue: true } }),
  ])
  const extra = { ...(q ? { q } : {}), ...(show ? { show } : {}) }

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Stock summary"
        description={`Stock on hand is worth ₹${formatINR(new Decimal((totals._sum.stockValue ?? 0).toString()))} at cost.`}
      />
      <Suspense><SearchBar placeholder="Search items…" /></Suspense>
      <div className="flex gap-3 text-sm">
        {[['', 'All items'], ['instock', 'In stock'], ['negative', 'Below zero']].map(([v, label]) => (
          <Link key={v} href={`/reports/stock${v ? `?show=${v}` : ''}`} className={(show ?? '') === v ? 'font-medium' : 'text-brand hover:underline'}>{label}</Link>
        ))}
      </div>
      <Card>
        {items.length === 0 ? (
          <EmptyState title="No items" description="Nothing matches." />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Item</Th>
                <Th numeric>Quantity</Th>
                <Th numeric>Average cost</Th>
                <Th numeric>Value at cost</Th>
                <Th numeric>Sale price</Th>
              </tr>
            </thead>
            <tbody>
              {items.map((it) => (
                <tr key={it.id} className="hover:bg-canvas">
                  <Td>
                    <Link href={`/reports/stock/${it.id}`} className="font-medium text-brand hover:underline">{it.name}</Link>
                    {Number(it.stockQty) < 0 && <Badge tone="danger" className="ml-2">Below zero</Badge>}
                  </Td>
                  <Td numeric>{Number(it.stockQty)} {it.unit}</Td>
                  <Td numeric>{it.avgCost == null ? '—' : `₹${formatINR(it.avgCost)}`}</Td>
                  <Td numeric>₹{formatINR(it.stockValue)}</Td>
                  <Td numeric>₹{formatINR(it.salePrice)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        <PaginationBar page={page} pageSize={PAGE_SIZE} total={total} basePath="/reports/stock" extraParams={extra} />
      </Card>
    </div>
  )
}
