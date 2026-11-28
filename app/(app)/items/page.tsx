import Link from 'next/link'
import { Suspense } from 'react'
import Decimal from 'decimal.js'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import type { Prisma } from '@prisma/client'
import { PageHeader, LinkButton, Card, Table, Th, Td, EmptyState, Badge, PaginationBar } from '@/components/ui'
import { SearchBar } from '@/components/search-bar'
import { formatINR } from '@/lib/gst'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Items — Accountant' }

const PAGE_SIZE = 50

export default async function ItemsPage(
  props: { searchParams: Promise<{ page?: string; q?: string; stock?: string }> }
) {
  const { page: pageStr, q, stock: stockFilter } = await props.searchParams
  const negativeOnly = stockFilter === 'negative'
  const page = Math.max(1, parseInt(pageStr ?? '1', 10) || 1)
  const { business } = await requireBusiness()

  const where: Prisma.ItemWhereInput = {
    businessId: business.id,
    ...(negativeOnly ? { stockQty: { lt: 0 } } : {}),
    ...(q ? {
      OR: [
        { name: { contains: q, mode: 'insensitive' } },
        { hsnCode: { contains: q, mode: 'insensitive' } },
      ],
    } : {}),
  }

  const [items, total, negativeCount] = await Promise.all([
    prisma.item.findMany({
      where,
      orderBy: { name: 'asc' },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    prisma.item.count({ where }),
    prisma.item.count({ where: { businessId: business.id, stockQty: { lt: 0 } } }),
  ])

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Items"
        description="Products and services you sell."
        action={
          <div className="flex gap-2">
            <LinkButton href="/items/import" variant="secondary">Import</LinkButton>
            <LinkButton href="/items/new">Add item</LinkButton>
          </div>
        }
      />

      <Suspense>
        <SearchBar placeholder="Search by name or HSN…" />
      </Suspense>

      {(negativeCount > 0 || negativeOnly) && (
        <div className="flex gap-2 text-sm">
          <Link href="/items" className={negativeOnly ? 'text-brand hover:underline' : 'font-medium'}>All items</Link>
          <span className="text-muted">·</span>
          <Link href="/items?stock=negative" className={negativeOnly ? 'font-medium text-danger' : 'text-danger hover:underline'}>
            Negative stock ({negativeCount})
          </Link>
        </div>
      )}

      <Card>
        {items.length === 0 ? (
          <EmptyState
            title="No items yet"
            description="Add what you sell so you can pick it on an invoice."
            action={
              <LinkButton href="/items/new" variant="secondary">
                Add your first item
              </LinkButton>
            }
          />
        ) : (
          <>
            <div className="hidden md:block">
              <Table>
                <thead>
                  <tr>
                    <Th>Item</Th>
                    <Th>HSN</Th>
                    <Th numeric>Sale price</Th>
                    <Th numeric>GST%</Th>
                    <Th>In stock</Th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => {
                    const stock = new Decimal(item.stockQty)
                    const lowStock = item.lowStockAt != null && stock.lessThanOrEqualTo(item.lowStockAt)
                    return (
                      <tr key={item.id} className="hover:bg-canvas">
                        <Td>
                          <Link
                            href={`/items/${item.id}`}
                            className="font-medium text-brand hover:underline"
                          >
                            {item.name}
                          </Link>
                        </Td>
                        <Td>{item.hsnCode ?? '—'}</Td>
                        <Td numeric>₹{formatINR(item.salePrice)}</Td>
                        <Td numeric>{Number(item.gstRatePct)}%</Td>
                        <Td>
                          <span className={stock.isNegative() ? 'text-danger' : lowStock ? 'text-warning' : ''}>
                            {Number(item.stockQty)} {item.unit}
                          </span>
                          {stock.isNegative() ? (
                            <Badge tone="danger" className="ml-2">Negative</Badge>
                          ) : lowStock && (
                            <Badge tone="warning" className="ml-2">Low</Badge>
                          )}
                        </Td>
                      </tr>
                    )
                  })}
                </tbody>
              </Table>
            </div>
            <div className="md:hidden divide-y divide-line">
              {items.map((item) => {
                const stock = new Decimal(item.stockQty)
                const lowStock = item.lowStockAt != null && stock.lessThanOrEqualTo(item.lowStockAt)
                return (
                  <Link key={item.id} href={`/items/${item.id}`} className="block px-4 py-3 hover:bg-canvas">
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-medium text-brand">{item.name}</span>
                      <span className="money text-sm font-semibold">₹{formatINR(item.salePrice)}</span>
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-xs text-muted">
                      {item.hsnCode && <span>HSN {item.hsnCode}</span>}
                      <span>{Number(item.gstRatePct)}% GST</span>
                    </div>
                    <div className={`mt-0.5 text-xs ${stock.isNegative() ? 'font-medium text-danger' : lowStock ? 'font-medium text-warning' : 'text-muted'}`}>
                      {Number(item.stockQty)} {item.unit} in stock{stock.isNegative() ? ' — negative' : lowStock ? ' — low' : ''}
                    </div>
                  </Link>
                )
              })}
            </div>
          </>
        )}
        <PaginationBar
          page={page}
          pageSize={PAGE_SIZE}
          total={total}
          basePath="/items"
          extraParams={{ ...(q ? { q } : {}), ...(negativeOnly ? { stock: 'negative' } : {}) }}
        />
      </Card>
    </div>
  )
}
