import * as XLSX from 'xlsx'
import Decimal from 'decimal.js'
import { prisma } from './db'
import { defuseFormula } from './csv'

export const STOCK_SORTS = ['name', 'qty', 'value'] as const
export type StockSortCol = (typeof STOCK_SORTS)[number]
export const UNCATEGORISED = 'Uncategorised'

export interface StockFilters {
  q?: string
  /** An item category, or UNCATEGORISED for items with none. */
  category?: string
  /** instock = quantity above zero, negative = below zero. */
  show?: string
  /** Only items at or under their low-stock level (Item.lowStockAt). */
  low?: boolean
  sort?: StockSortCol
  dir?: 'asc' | 'desc'
}

export interface StockRow {
  id: string
  name: string
  category: string
  unit: string
  qty: Decimal
  avgCost: Decimal | null
  value: Decimal
  salePrice: Decimal
  lowStockAt: Decimal | null
  isLow: boolean
}

export interface CategoryGroup {
  category: string
  rows: StockRow[]
  value: Decimal
}

/** Read the report's query string into filters, ignoring anything unrecognised so URLs stay shareable. */
export function stockFiltersFromParams(p: { get(k: string): string | null }): StockFilters {
  const sort = STOCK_SORTS.find((s) => s === p.get('sort'))
  const dir = p.get('dir')
  return {
    q: p.get('q')?.trim() || undefined,
    category: p.get('category') || undefined,
    show: p.get('show') === 'instock' || p.get('show') === 'negative' ? (p.get('show') as string) : undefined,
    low: p.get('low') === '1',
    sort,
    dir: dir === 'asc' || dir === 'desc' ? dir : undefined,
  }
}

/** Sort rows; ties fall back to the name so the order is stable. Defaults: value high to low; name sorts A to Z. */
export function sortStockRows(rows: StockRow[], sort: StockSortCol = 'value', dir?: 'asc' | 'desc'): StockRow[] {
  const d = dir ?? (sort === 'name' ? 'asc' : 'desc')
  const sign = d === 'asc' ? 1 : -1
  return [...rows].sort((a, b) => {
    const c = sort === 'name' ? a.name.localeCompare(b.name) : sort === 'qty' ? a.qty.comparedTo(b.qty) : a.value.comparedTo(b.value)
    return c !== 0 ? c * sign : a.name.localeCompare(b.name)
  })
}

/** Group rows by category (A to Z, uncategorised last) with the stock value subtotal of each. Row order within a group is kept. */
export function groupByCategory(rows: StockRow[]): CategoryGroup[] {
  const map = new Map<string, CategoryGroup>()
  for (const r of rows) {
    const g = map.get(r.category) ?? { category: r.category, rows: [], value: new Decimal(0) }
    g.rows.push(r)
    g.value = g.value.plus(r.value)
    map.set(r.category, g)
  }
  return [...map.values()].sort((a, b) =>
    a.category === UNCATEGORISED ? 1 : b.category === UNCATEGORISED ? -1 : a.category.localeCompare(b.category),
  )
}

export interface StockReport {
  rows: StockRow[]
  groups: CategoryGroup[]
  totalValue: Decimal
}

/** The filtered, sorted stock summary for one business (every matching item; the page paginates). */
export async function stockReport(businessId: string, f: StockFilters = {}): Promise<StockReport> {
  const items = await prisma.item.findMany({
    where: {
      businessId,
      ...(f.q ? { name: { contains: f.q, mode: 'insensitive' } } : {}),
      ...(f.category ? { category: f.category === UNCATEGORISED ? null : f.category } : {}),
      ...(f.show === 'negative' ? { stockQty: { lt: 0 } } : f.show === 'instock' ? { stockQty: { gt: 0 } } : {}),
    },
    select: { id: true, name: true, category: true, unit: true, stockQty: true, avgCost: true, stockValue: true, salePrice: true, lowStockAt: true },
  })
  let rows: StockRow[] = items.map((it) => {
    const qty = new Decimal(it.stockQty.toString())
    const lowStockAt = it.lowStockAt == null ? null : new Decimal(it.lowStockAt.toString())
    return {
      id: it.id,
      name: it.name,
      category: it.category?.trim() || UNCATEGORISED,
      unit: it.unit,
      qty,
      avgCost: it.avgCost == null ? null : new Decimal(it.avgCost.toString()),
      value: new Decimal(it.stockValue.toString()),
      salePrice: new Decimal(it.salePrice.toString()),
      lowStockAt,
      isLow: lowStockAt !== null && qty.lessThanOrEqualTo(lowStockAt),
    }
  })
  if (f.low) rows = rows.filter((r) => r.isLow)
  rows = sortStockRows(rows, f.sort, f.dir)
  return {
    rows,
    groups: groupByCategory(rows),
    totalValue: rows.reduce((s, r) => s.plus(r.value), new Decimal(0)),
  }
}

const num = (d: Decimal | null, dp = 2) => (d === null ? null : Number(d.toFixed(dp)))

/** The report as an Excel workbook: every item with plain-number amounts, then a subtotal per category. */
export function stockReportWorkbook(report: StockReport): Buffer {
  const wb = XLSX.utils.book_new()

  const itemHeaders = ['Category', 'Item', 'Unit', 'Quantity', 'Average cost', 'Value at cost', 'Sale price', 'Low-stock level', 'Low stock']
  const itemRows = report.rows.map((r) => [
    defuseFormula(r.category), defuseFormula(r.name), defuseFormula(r.unit),
    num(r.qty, 3), num(r.avgCost, 4), num(r.value), num(r.salePrice), num(r.lowStockAt, 3), r.isLow ? 'Yes' : 'No',
  ])
  const ws = XLSX.utils.aoa_to_sheet([itemHeaders, ...itemRows])
  ws['!cols'] = itemHeaders.map((h) => ({ wch: Math.max(h.length + 2, 14) }))
  XLSX.utils.book_append_sheet(wb, ws, 'Stock summary')

  const catHeaders = ['Category', 'Items', 'Value at cost']
  const catRows = [
    ...report.groups.map((g) => [defuseFormula(g.category), g.rows.length, num(g.value)]),
    ['Total', report.rows.length, num(report.totalValue)],
  ]
  const ws2 = XLSX.utils.aoa_to_sheet([catHeaders, ...catRows])
  ws2['!cols'] = catHeaders.map((h) => ({ wch: Math.max(h.length + 2, 16) }))
  XLSX.utils.book_append_sheet(wb, ws2, 'By category')

  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer
}
