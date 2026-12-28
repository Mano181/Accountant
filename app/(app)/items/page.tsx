import Link from 'next/link'
import { Suspense } from 'react'
import Decimal from 'decimal.js'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import type { Prisma } from '@prisma/client'
import { PageHeader, LinkButton, Card, Table, Th, Td, EmptyState, Badge, PaginationBar, SortableHeader } from '@/components/ui'
import { ListToolbar, ParamSelect } from '@/components/list-toolbar'
import { itemCategories } from '@/lib/item-categories'
import { formatINR } from '@/lib/gst'
import { listSort } from '@/lib/list-sort'
import { NoMatches } from '@/components/no-matches'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Items — Accountant' }

const PAGE_SIZE = 50

export default async function ItemsPage(
  props: { searchParams: Promise<{ page?: string; q?: string; stock?: string; category?: string; sort?: string; dir?: string }> }
) {
  const { page: pageStr, q, stock: stockFilter, category, sort, dir } = await props.searchParams
  const negativeOnly = stockFilter === 'negative'
  const lowOnly = stockFilter === 'low'
  const sorted = listSort(sort, dir, ['name', 'salePrice', 'stockQty'] as const, 'name', 'asc')
  const page = Math.max(1, parseInt(pageStr ?? '1', 10) || 1)
  const { business } = await requireBusiness()

  const lowIds = (await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM "Item"
    WHERE "businessId" = ${business.id}
      AND "lowStockAt" IS NOT NULL
      AND "stockQty"::numeric <= "lowStockAt"::numeric
  `).map((r) => r.id)

  const where: Prisma.ItemWhereInput = {
    businessId: business.id,
    ...(lowOnly ? { id: { in: lowIds } } : {}),
    ...(negativeOnly ? { stockQty: { lt: 0 } } : {}),
    ...(category ? { category } : {}),
    ...(q ? {
      OR: [
        { name: { contains: q, mode: 'insensitive' } },
        { hsnCode: { contains: q, mode: 'insensitive' } },
      ],
    } : {}),
  }

  const categories = await itemCategories(business.id)
  const [items, total, negativeCount] = await Promise.all([
    prisma.item.findMany({
      where,
      orderBy: { [sorted.col]: sorted.dir },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    prisma.item.count({ where }),
    prisma.item.count({ where: { businessId: business.id, stockQty: { lt: 0 } } }),
  ])

  // Quantities on order: promised to customers and expected from suppliers, for the items on this page
  const pageIds = items.map((i) => i.id)
  const pendingBy = async (table: 'SaleOrderLine' | 'PurchaseOrderLine', parent: 'SaleOrder' | 'PurchaseOrder') => {
    const rows = await prisma.$queryRawUnsafe<{ itemId: string; pending: string }[]>(
      `SELECT l."itemId", SUM(l."qty" - l."fulfilledQty")::text AS pending
       FROM "${table}" l JOIN "${parent}" o ON o."id" = l."orderId"
       WHERE o."businessId" = $1 AND o."status"::text IN ('OPEN', 'PARTIAL') AND l."itemId" = ANY($2)
       GROUP BY l."itemId"`,
      business.id,
      pageIds,
    )
    return new Map(rows.map((r) => [r.itemId, new Decimal(r.pending)]))
  }
  const [promised, expected] = pageIds.length
    ? await Promise.all([pendingBy('SaleOrderLine', 'SaleOrder'), pendingBy('PurchaseOrderLine', 'PurchaseOrder')])
    : [new Map<string, Decimal>(), new Map<string, Decimal>()]
  const onOrder = (id: string, unit: string) => {
    const owed = promised.get(id), coming = expected.get(id)
    if (!owed?.greaterThan(0) && !coming?.greaterThan(0)) return null
    return (
      <span className="block text-xs text-muted">
        {coming?.greaterThan(0) && <>{Number(coming)} {unit} coming</>}
        {coming?.greaterThan(0) && owed?.greaterThan(0) && ' · '}
        {owed?.greaterThan(0) && <>{Number(owed)} {unit} promised</>}
      </span>
    )
  }

  // Switching between all, low and negative stock keeps the search and category
  const stockHref = (stock?: string) => {
    const sp = new URLSearchParams({ ...(q && { q }), ...(category && { category }), ...(stock && { stock }) })
    return sp.size ? `/items?${sp}` : '/items'
  }
  const sortExtra: Record<string, string> = { ...(q && { q }), ...(stockFilter && { stock: stockFilter }), ...(category && { category }) }

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Items"
        description="Products and services you sell."
        action={
          <div className="flex gap-2">
            <LinkButton href="/items/import" variant="secondary">Import</LinkButton>
            <LinkButton href={`/items/labels${category ? `?category=${encodeURIComponent(category)}` : ''}`} variant="secondary">Print labels</LinkButton>
            <LinkButton href="/items/new">Add item</LinkButton>
          </div>
        }
      />

      <Suspense>
        <ListToolbar placeholder="Search by name or HSN…" count={total}>
          {categories.length > 0 && (
            <ParamSelect
              param="category"
              label="Category"
              allLabel="All categories"
              options={categories.map((c) => ({ value: c, label: c }))}
            />
          )}
        </ListToolbar>
      </Suspense>

      {(negativeCount > 0 || lowIds.length > 0 || negativeOnly || lowOnly) && (
        <div className="flex gap-2 text-sm">
          <Link href={stockHref()} className={negativeOnly || lowOnly ? 'text-brand hover:underline' : 'font-medium'}>All items</Link>
          <span className="text-muted">·</span>
          <Link href={stockHref('low')} className={lowOnly ? 'font-medium text-warning' : 'text-warning hover:underline'}>
            Low stock ({lowIds.length})
          </Link>
          <span className="text-muted">·</span>
          <Link href={stockHref('negative')} className={negativeOnly ? 'font-medium text-danger' : 'text-danger hover:underline'}>
            Negative stock ({negativeCount})
          </Link>
        </div>
      )}

      <Card>
        {items.length === 0 && (q || stockFilter || category) ? (
          <NoMatches clearHref="/items" />
        ) : items.length === 0 ? (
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
                    <SortableHeader label="Item" column="name" sort={sorted.col} dir={sorted.dir} basePath="/items" extraParams={sortExtra} />
                    <Th>HSN</Th>
                    <SortableHeader label="Sale price" column="salePrice" sort={sorted.col} dir={sorted.dir} basePath="/items" extraParams={sortExtra} numeric />
                    <Th numeric>GST%</Th>
                    <SortableHeader label="In stock" column="stockQty" sort={sorted.col} dir={sorted.dir} basePath="/items" extraParams={sortExtra} />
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
                          {item.category && <span className="ml-2 text-xs text-muted">{item.category}</span>}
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
                          {onOrder(item.id, item.unit)}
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
                    {onOrder(item.id, item.unit)}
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
          extraParams={{ ...(q ? { q } : {}), ...(negativeOnly ? { stock: 'negative' } : {}), ...(lowOnly ? { stock: 'low' } : {}), ...(category ? { category } : {}), ...(sort ? { sort } : {}), ...(dir ? { dir } : {}) }}
        />
      </Card>
    </div>
  )
}
