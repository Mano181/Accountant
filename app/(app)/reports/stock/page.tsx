import Link from 'next/link'
import { requireOwnerBusiness } from '@/lib/roles'
import { formatRupees } from '@/lib/gst'
import { PageHeader, Card, Table, Th, Td, Badge, PaginationBar, EmptyState, Button, LinkButton, Input, Select } from '@/components/ui'
import { itemCategories } from '@/lib/item-categories'
import { stockFiltersFromParams, stockReport, UNCATEGORISED, type StockRow } from '@/lib/stock-report'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Stock summary — Accountant' }
const PAGE_SIZE = 100

type Params = { q?: string; page?: string; show?: string; category?: string; low?: string; sort?: string; dir?: string; group?: string }

export default async function StockReportPage(props: { searchParams: Promise<Params> }) {
  const sp = await props.searchParams
  const page = Math.max(1, parseInt(sp.page ?? '1', 10) || 1)
  const { business } = await requireOwnerBusiness()

  const filters = stockFiltersFromParams(new URLSearchParams(Object.entries(sp).filter((e): e is [string, string] => typeof e[1] === 'string')))
  const grouped = sp.group === '1'
  const [report, categories] = await Promise.all([stockReport(business.id, filters), itemCategories(business.id)])

  // The URL that reproduces this view, for paging and the Excel export
  const view: Record<string, string> = {
    ...(filters.q ? { q: filters.q } : {}),
    ...(filters.category ? { category: filters.category } : {}),
    ...(filters.show ? { show: filters.show } : {}),
    ...(filters.low ? { low: '1' } : {}),
    ...(filters.sort ? { sort: filters.sort } : {}),
    ...(filters.dir ? { dir: filters.dir } : {}),
    ...(grouped ? { group: '1' } : {}),
  }
  const exportHref = `/api/reports/stock?${new URLSearchParams({ ...view, format: 'xlsx' })}`
  const pageRows = grouped ? report.rows : report.rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
  const filtered = Boolean(filters.q || filters.category || filters.show || filters.low)

  const row = (it: StockRow) => (
    <tr key={it.id} className="hover:bg-canvas">
      <Td>
        <Link href={`/reports/stock/${it.id}`} className="font-medium text-brand hover:underline">{it.name}</Link>
        {it.qty.isNegative() && <Badge tone="danger" className="ml-2">Below zero</Badge>}
        {!it.qty.isNegative() && it.isLow && <Badge tone="warning" className="ml-2">Low stock</Badge>}
      </Td>
      <Td>{it.category}</Td>
      <Td numeric>{Number(it.qty)} {it.unit}</Td>
      <Td numeric>{it.avgCost == null ? '—' : formatRupees(it.avgCost)}</Td>
      <Td numeric>{formatRupees(it.value)}</Td>
      <Td numeric>{formatRupees(it.salePrice)}</Td>
    </tr>
  )

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Stock summary"
        description={`${filtered ? 'Matching items are' : 'Stock on hand is'} worth ${formatRupees(report.totalValue)} at cost.`}
        action={<LinkButton href={exportHref} variant="secondary">Download Excel</LinkButton>}
      />
      <form method="get" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Input name="q" defaultValue={filters.q} placeholder="Search items…" aria-label="Search items" />
        <Select name="category" defaultValue={filters.category ?? ''} aria-label="Category">
          <option value="">All categories</option>
          {categories.map((c) => <option key={c} value={c}>{c}</option>)}
          <option value={UNCATEGORISED}>{UNCATEGORISED}</option>
        </Select>
        <Select name="show" defaultValue={filters.show ?? ''} aria-label="Stock level">
          <option value="">All items</option>
          <option value="instock">In stock</option>
          <option value="negative">Below zero</option>
        </Select>
        <Select name="sort" defaultValue={`${filters.sort ?? 'value'}`} aria-label="Sort by">
          <option value="value">Sort: value (high to low)</option>
          <option value="name">Sort: name</option>
          <option value="qty">Sort: quantity (high to low)</option>
        </Select>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="low" value="1" defaultChecked={filters.low} className="accent-brand" /> Low stock only
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="group" value="1" defaultChecked={grouped} className="accent-brand" /> Group by category
        </label>
        <div className="flex gap-2">
          <Button type="submit">Apply</Button>
          {(filtered || grouped) && <LinkButton href="/reports/stock" variant="ghost">Clear</LinkButton>}
        </div>
      </form>

      {report.groups.length > 1 && !grouped && (
        <Card>
          <Table>
            <thead>
              <tr><Th>Category</Th><Th numeric>Items</Th><Th numeric>Value at cost</Th></tr>
            </thead>
            <tbody>
              {report.groups.map((g) => (
                <tr key={g.category}>
                  <Td>{g.category}</Td>
                  <Td numeric>{g.rows.length}</Td>
                  <Td numeric>{formatRupees(g.value)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}

      <Card>
        {report.rows.length === 0 ? (
          <EmptyState title="No items" description="Nothing matches." />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Item</Th>
                <Th>Category</Th>
                <Th numeric>Quantity</Th>
                <Th numeric>Average cost</Th>
                <Th numeric>Value at cost</Th>
                <Th numeric>Sale price</Th>
              </tr>
            </thead>
            <tbody>
              {grouped
                ? report.groups.flatMap((g) => [
                    ...g.rows.map(row),
                    <tr key={`sub-${g.category}`} className="bg-canvas font-medium">
                      <Td colSpan={4}>{g.category} subtotal ({g.rows.length} item{g.rows.length === 1 ? '' : 's'})</Td>
                      <Td numeric>{formatRupees(g.value)}</Td>
                      <Td />
                    </tr>,
                  ])
                : pageRows.map(row)}
            </tbody>
          </Table>
        )}
        {!grouped && <PaginationBar page={page} pageSize={PAGE_SIZE} total={report.rows.length} basePath="/reports/stock" extraParams={view} />}
      </Card>
    </div>
  )
}
