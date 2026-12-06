import { describe, it, expect } from 'vitest'
import * as XLSX from 'xlsx'
import {
  parseAmount, parseVyaparParties, parseVyaparStock, matchParty, typeConflict, sniffSpreadsheet, vyaparFileError,
  formatCutoverSummary, parseCutoverSummary,
} from './vyapar-import'

const book = (rows: unknown[][], bookType: 'xlsx' | 'biff8' = 'xlsx') => {
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Sheet1')
  return XLSX.write(wb, { type: 'buffer', bookType }) as Buffer
}

describe('parseAmount', () => {
  it('reads numbers, symbols, thousands separators, brackets and Dr/Cr', () => {
    expect(parseAmount(12.5)?.value.toString()).toBe('12.5')
    expect(parseAmount('₹ 1,23,456.50')?.value.toString()).toBe('123456.5')
    expect(parseAmount('(500)')?.value.toString()).toBe('-500')
    expect(parseAmount('2,000 Dr')).toMatchObject({ side: 'DR' })
    expect(parseAmount('2,000 Cr')?.side).toBe('CR')
    expect(parseAmount('')).toBeUndefined()
    expect(parseAmount('abc')).toBeNull()
  })
})

describe('parseVyaparParties', () => {
  const title = [['All Parties Report'], [''], ['Party Name', 'Address', 'GSTIN', 'Receivable Balance', 'Payable Balance', 'Credit Limit']]
  it('reads separate receivable and (negative) payable columns, skipping title, blank and total rows', () => {
    const buf = book([
      ...title, ['', '', '', '', '', ''],
      ['Party A', 'Street 1', '', 1500.5, '', ''],
      ['Party B', '', '', '', -2000, ''],
      ['Party C', '', '', 0, '', ''],
      ['Party D', '', '', '1,000', '', ''],
      ['Total', '', '', 2500.5, -2000, ''],
    ], 'biff8')
    const r = parseVyaparParties(buf)
    expect(r.parties.map((p) => [p.name, p.type, p.direction, p.amount])).toEqual([
      ['Party A', 'CUSTOMER', 'RECEIVABLE', '1500.50'],
      ['Party B', 'SUPPLIER', 'PAYABLE', '2000.00'],
      ['Party C', 'CUSTOMER', 'NONE', '0.00'],
      ['Party D', 'CUSTOMER', 'RECEIVABLE', '1000.00'],
    ])
    expect(r.totals).toEqual({ receivable: '2500.50', payable: '2000.00', count: 4 })
    expect(r.declared).toEqual({ receivable: '2500.50', payable: '2000.00' })
    expect(r.warnings).toEqual([])
    expect(r.parties[1].warnings.join()).toMatch(/no GSTIN/)
  })

  it('reads one Balance column with Dr/Cr text or a sign, and flags duplicates, bad GSTIN and bad amounts', () => {
    const r = parseVyaparParties(book([
      ['Party Name', 'Phone No.', 'GSTIN', 'Balance'],
      ['Party A', 9876543210, '', '5,000 Dr'],
      ['Party B', '', '', '700 Cr'],
      ['Party C', '', '', -300],
      ['party a', '', '', 10],
      ['Party E', '', '33AAAAA0000A1Z5', 20],
      ['Party F', '', '', 'n/a'],
      ['', '', '', 5],
    ]))
    expect(r.parties.map((p) => [p.name, p.direction, p.amount])).toEqual([
      ['Party A', 'RECEIVABLE', '5000.00'], ['Party B', 'PAYABLE', '700.00'], ['Party C', 'PAYABLE', '300.00'],
      ['party a', 'RECEIVABLE', '10.00'], ['Party E', 'RECEIVABLE', '20.00'],
    ])
    expect(r.parties[3].duplicate).toBe(true)
    expect(r.parties[4].gstin).toBe('')
    expect(r.parties[4].warnings.join()).toMatch(/GSTIN/)
    expect(r.skipped.map((s) => s.reason)).toEqual(['The balance is not a number', 'No party name'])
  })

  it('warns when the file total differs and rejects other reports', () => {
    const r = parseVyaparParties(book([['Party Name', 'Receivable Balance', 'Payable Balance'], ['Party A', 100, ''], ['Total', 999, '']]))
    expect(r.warnings[0]).toMatch(/differs/)
    expect(() => parseVyaparParties(book([['Foo', 'Bar']]))).toThrow(/All Party Report/)
  })
})

describe('parseVyaparStock', () => {
  it('reads closing quantity (as text), ignores the total row, and flags negative, zero and costless stock', () => {
    const r = parseVyaparStock(book([
      ['Generated on some day'], [''],
      ['SL No.', 'Item Name', 'Opening Quantity', 'Quantity In', 'Quantity Out', 'Closing Quantity'], [''],
      [1, 'Item A', '0.00', '10.00', '4.00', '6.00'],
      [2, 'Item B', '0.00', '0.00', '3.00', '-3.00'],
      [3, 'Item C', '0.00', '0.00', '0.00', '0.00'],
      [4, 'Item A', '0.00', '1.00', '0.00', '1.00'],
      ['', 'Total', '0.00', '11.00', '7.00', '4.00'],
    ]))
    expect(r.items.map((i) => [i.name, i.fileQty, i.qty])).toEqual([
      ['Item A', '6', '6'], ['Item B', '-3', '0'], ['Item C', '0', '0'], ['Item A', '1', '1'],
    ])
    expect(r.items[3].duplicate).toBe(true)
    expect(r.totals).toMatchObject({ count: 4, qty: '4', negativeCount: 1, zeroCount: 1, value: null })
    expect(r.declared).toEqual({ qty: '4' })
    expect(r.warnings).toEqual([])
    expect(r.items[1].warnings.join()).toMatch(/Negative stock/)
  })

  it('costs stock from value/qty when present, else purchase price, and keeps sale price, unit, category', () => {
    const r = parseVyaparStock(book([
      ['Item Name', 'Category', 'Unit', 'Sale Price', 'Purchase Price', 'Stock Value', 'Closing Quantity'],
      ['Item A', 'Wire', 'MTR', '₹ 120', 90, '1,000.00', '₹ 10'],
      ['Item B', '', '', 50, 30, '', 4],
    ]))
    expect(r.items[0]).toMatchObject({ cost: '100', salePrice: '120', unit: 'MTR', category: 'Wire', qty: '10' })
    expect(r.items[1]).toMatchObject({ cost: '30', unit: 'PCS' })
    expect(r.totals.value).toBe('1120.00')
  })

  it('computes closing from opening + in - out when no closing column', () => {
    const r = parseVyaparStock(book([['Item Name', 'Opening Quantity', 'Quantity In', 'Quantity Out'], ['Item A', 5, 3, 2]]))
    expect(r.items[0].qty).toBe('6')
  })
})

describe('matching and helpers', () => {
  const existing = [
    { id: '1', name: 'Party  A', type: 'CUSTOMER', gstin: '33AAAAA0000A1Z5', phone: '98765 43210', openingBalance: '0' },
    { id: '2', name: 'Party B', type: 'SUPPLIER', gstin: null, phone: null, openingBalance: '0' },
  ]
  it('matches by GSTIN, then phone, then name', () => {
    expect(matchParty(existing, { gstin: '33AAAAA0000A1Z5', phone: '', name: 'x' })?.id).toBe('1')
    expect(matchParty(existing, { gstin: '', phone: '9876543210', name: 'x' })?.id).toBe('1')
    expect(matchParty(existing, { gstin: '', phone: '', name: 'party b' })?.id).toBe('2')
    expect(matchParty(existing, { gstin: '', phone: '', name: 'nobody' })).toBeNull()
  })
  it('flags type conflicts', () => {
    expect(typeConflict('SUPPLIER', 'RECEIVABLE')).toBe(true)
    expect(typeConflict('CUSTOMER', 'PAYABLE')).toBe(true)
    expect(typeConflict('CUSTOMER', 'RECEIVABLE')).toBe(false)
    expect(typeConflict('SUPPLIER', 'NONE')).toBe(false)
  })
  it('validates file content, not just the name', () => {
    const x = book([['a']]), s = book([['a']], 'biff8')
    expect(sniffSpreadsheet(x)).toBe('xlsx')
    expect(sniffSpreadsheet(s)).toBe('xls')
    expect(vyaparFileError('a.xls', s.length, s)).toBeNull()
    expect(vyaparFileError('a.xls', 3, Buffer.from('MZ\0'))).toMatch(/not a real/)
    expect(vyaparFileError('a.pdf', 3, Buffer.from('abc'))).toMatch(/Upload/)
    expect(vyaparFileError('a.csv', 6 * 1024 * 1024, Buffer.from('a,b'))).toMatch(/5 MB/)
    expect(vyaparFileError('a.csv', 3, Buffer.from('a,b'))).toBeNull()
  })
  it('round-trips the cut-over summary', () => {
    const f = { date: '2026-04-01', receivable: '10.00', payable: null, stockValue: '5.50', cashBank: null }
    expect(parseCutoverSummary(formatCutoverSummary(f, 'parties 1 new'))).toEqual(f)
  })
})
