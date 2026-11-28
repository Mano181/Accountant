import { describe, it, expect } from 'vitest'
import * as XLSX from 'xlsx'
import { parseItemSheet, buildTemplate } from './item-import'

function sheet(aoa: unknown[][]): Buffer {
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'S')
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer
}

const H = ['Item Name', 'HSN/SAC', 'Barcode', 'Unit', 'Sale Price', 'Purchase Price', 'GST %', 'Opening Stock', 'Low Stock Alert']

function parsePartyLessSheet() {
  return parseItemSheet(
    sheet([
      ['Item Name', 'Sale Price', 'Wholesale Price', 'Category'],
      ['Fan', 1500, 1300, 'Fans'],
      ['Wire', 50, '', ''],
    ]),
  )
}

describe('parseItemSheet', () => {
  it('parses valid rows, including numeric HSN and "18%" GST', () => {
    const { items, skipped } = parseItemSheet(
      sheet([H, ['Fan', 8414, '123', 'nos', 1500.5, 1000, '18%', 10, 2]]),
    )
    expect(skipped).toEqual([])
    expect(items).toHaveLength(1)
    expect(items[0].row).toBe(2)
    expect(items[0].data).toMatchObject({
      name: 'Fan', hsnCode: '8414', barcode: '123', unit: 'NOS',
      salePrice: 1500.5, purchasePrice: 1000, gstRatePct: 18, openingStock: 10, lowStockAt: 2,
    })
  })

  it('defaults unit, GST and stock when blank', () => {
    const { items } = parseItemSheet(sheet([H, ['Wire', '', '', '', 50, '', '', '', '']]))
    expect(items[0].data).toMatchObject({ unit: 'PCS', gstRatePct: 0, openingStock: 0 })
  })

  it('skips bad rows with row numbers and reasons, and ignores blank rows', () => {
    const { items, skipped } = parseItemSheet(
      sheet([
        H,
        ['Good', '', '', '', 10, '', '', '', ''],
        ['', '', '', '', 10, '', '', '', ''],
        [],
        ['No price', '', '', '', '', '', '', '', ''],
        ['Bad HSN', '12', '', '', 10, '', '', '', ''],
        ['Bad unit', '', '', 'XYZ', 10, '', '', '', ''],
        ['Neg price', '', '', '', -5, '', '', '', ''],
      ]),
    )
    expect(items.map((i) => i.data.name)).toEqual(['Good'])
    expect(skipped.map((s) => s.row)).toEqual([3, 5, 6, 7, 8])
    expect(skipped[1].reason).toContain('Sale Price is required')
    expect(skipped[2].reason).toContain('HSN/SAC')
  })

  it('finds the header under title rows and accepts alias headers', () => {
    const { items } = parseItemSheet(
      sheet([['Stock report'], [], ['name', 'selling price'], ['Lamp', 99]]),
    )
    expect(items[0]).toMatchObject({ row: 4, data: { name: 'Lamp', salePrice: 99 } })
  })

  it('accepts a minimal file: Item Name, Sale Price, Purchase Price, Item Stock Quantity', () => {
    const { items, skipped } = parseItemSheet(
      sheet([['Item Name', 'Sale Price', 'Purchase Price', 'Item Stock Quantity'], ['Fan', 1500, 1000, 12]]),
    )
    expect(skipped).toEqual([])
    expect(items[0].data).toMatchObject({
      name: 'Fan', salePrice: 1500, purchasePrice: 1000, openingStock: 12, unit: 'PCS', gstRatePct: 0,
    })
  })

  it('reads Wholesale Price and Category, and treats them as optional', () => {
    const { items, skipped } = parsePartyLessSheet()
    expect(skipped).toEqual([])
    expect(items[0].data).toMatchObject({ name: 'Fan', salePrice: 1500, wholesalePrice: 1300, category: 'Fans' })
    expect(items[1].data.wholesalePrice).toBeUndefined()
    expect(items[1].data.category).toBeUndefined()
  })

  it('rejects files without the required columns', () => {
    expect(() => parseItemSheet(sheet([['Foo', 'Bar'], [1, 2]]))).toThrow(/Item Name/)
    expect(() => parseItemSheet(sheet([['Item Name'], ['x']]))).toThrow(/Sale Price/)
  })

  it('round-trips its own template', () => {
    const { items, skipped } = parseItemSheet(buildTemplate())
    expect(items).toEqual([])
    expect(skipped).toEqual([])
  })
})
