import 'dotenv/config'
import * as XLSX from 'xlsx'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'

const { prisma } = await import('@/lib/db')
const { stockReport, stockReportWorkbook, stockFiltersFromParams, UNCATEGORISED } = await import('@/lib/stock-report')

let bizId = ''
const item = (name: string, category: string | null, qty: number, value: number, lowStockAt?: number) =>
  prisma.item.create({
    data: {
      businessId: bizId, name, category, unit: 'PCS', salePrice: '100', stockQty: String(qty), stockValue: String(value),
      avgCost: qty > 0 ? String(value / qty) : null, ...(lowStockAt === undefined ? {} : { lowStockAt: String(lowStockAt) }),
    },
  })

beforeAll(async () => {
  bizId = (await prisma.business.create({ data: { name: 'Stock Rpt Biz', stateCode: '33' } })).id
  await item('Ceiling Fan', 'Fans', 10, 20000, 5)
  await item('Table Fan', 'Fans', 2, 3000, 5) // low
  await item('LED Bulb', 'Lighting', 50, 2500, 20)
  await item('Wire Coil', null, 4, 800)
  await item('=HYPERLINK("x")', 'Lighting', 1, 100) // formula-looking name
  await item('Oversold', 'Lighting', -3, -300, 2) // negative, also at/under its level
})
afterAll(async () => { await prisma.business.deleteMany({ where: { id: bizId } }) })

describe('stock summary data', () => {
  it('sorts by value high to low by default, and by name or quantity on request', async () => {
    const byValue = await stockReport(bizId)
    expect(byValue.rows[0].name).toBe('Ceiling Fan')
    expect((await stockReport(bizId, { sort: 'name' })).rows.map((r) => r.name)[0]).toBe('=HYPERLINK("x")')
    const byQty = await stockReport(bizId, { sort: 'qty', dir: 'asc' })
    expect(byQty.rows[0].name).toBe('Oversold')
  })

  it('groups by category with a value subtotal each, uncategorised last', async () => {
    const r = await stockReport(bizId)
    expect(r.groups.map((g) => g.category)).toEqual(['Fans', 'Lighting', UNCATEGORISED])
    expect(r.groups.map((g) => g.value.toNumber())).toEqual([23000, 2300, 800])
    expect(r.totalValue.toNumber()).toBe(26100)
  })

  it('filters by category (and by none), name, stock level, and low stock only', async () => {
    expect((await stockReport(bizId, { category: 'Fans' })).rows).toHaveLength(2)
    expect((await stockReport(bizId, { category: UNCATEGORISED })).rows.map((r) => r.name)).toEqual(['Wire Coil'])
    expect((await stockReport(bizId, { q: 'fan' })).rows).toHaveLength(2)
    expect((await stockReport(bizId, { show: 'negative' })).rows.map((r) => r.name)).toEqual(['Oversold'])
    const low = await stockReport(bizId, { low: true, sort: 'name' })
    expect(low.rows.map((r) => r.name).sort()).toEqual(['Oversold', 'Table Fan'])
    expect(low.totalValue.toNumber()).toBe(2700)
  })

  it('reads shareable URL params, ignoring junk', () => {
    const f = stockFiltersFromParams(new URLSearchParams('q=fan&category=Fans&low=1&sort=qty&dir=asc&show=weird'))
    expect(f).toMatchObject({ q: 'fan', category: 'Fans', low: true, sort: 'qty', dir: 'asc', show: undefined })
    expect(stockFiltersFromParams(new URLSearchParams('sort=drop&dir=up')).sort).toBeUndefined()
  })
})

describe('stock summary Excel export', () => {
  it('has plain-number amounts, a category subtotal sheet, and defused text', async () => {
    const buf = stockReportWorkbook(await stockReport(bizId, { sort: 'name' }))
    const wb = XLSX.read(buf, { type: 'buffer' })
    expect(wb.SheetNames).toEqual(['Stock summary', 'By category'])
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['Stock summary'])
    expect(rows).toHaveLength(6)
    const fan = rows.find((r) => r['Item'] === 'Ceiling Fan')!
    expect(fan['Value at cost']).toBe(20000)
    expect(fan['Quantity']).toBe(10)
    expect(rows.some((r) => r['Item'] === `'=HYPERLINK("x")`)).toBe(true)
    expect(rows.every((r) => !String(r['Item']).startsWith('='))).toBe(true)
    const cats = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['By category'])
    expect(cats.map((c) => [c['Category'], c['Value at cost']])).toEqual([['Fans', 23000], ['Lighting', 2300], [UNCATEGORISED, 800], ['Total', 26100]])
  })
})
