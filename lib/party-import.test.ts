import { describe, it, expect } from 'vitest'
import * as XLSX from 'xlsx'
import { parsePartySheet, buildPartyTemplate } from './party-import'

function sheet(aoa: unknown[][]): Buffer {
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'S')
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer
}
const H = ['Party Name', 'Type', 'Phone', 'Email', 'GSTIN', 'State', 'Address', 'Opening Balance', 'Price Level', 'Credit Limit']

describe('parsePartySheet', () => {
  it('reads types, state names and codes, wholesale level, balances and limits', () => {
    const { parties, skipped } = parsePartySheet(sheet([
      H,
      ['Ravi Traders', 'Customer', 9876543210, 'r@x.com', '', 'Tamil Nadu', '1 Main Rd', '1,500.50', 'Wholesale', '50000'],
      ['Metro Supplies', 'Supplier', '98765 43211', '', '27AAPFU0939F1ZV', '', '', 2000, '', ''],
      ['Both Ltd', 'both', '', '', '', '29-Karnataka', '', '', 'retail', ''],
    ]))
    expect(skipped).toEqual([])
    expect(parties).toHaveLength(3)
    expect(parties[0].data).toMatchObject({ name: 'Ravi Traders', type: 'CUSTOMER', stateCode: '33', openingBalance: 1500.5, priceLevel: 'WHOLESALE', creditLimit: 50000 })
    expect(parties[0].data.phone).toBe('9876543210')
    // With a GSTIN the state is taken from it
    expect(parties[1].data).toMatchObject({ type: 'SUPPLIER', stateCode: '27', openingBalance: 2000, priceLevel: 'RETAIL' })
    expect(parties[2].data).toMatchObject({ type: 'BOTH', stateCode: '29' })
  })

  it('skips bad rows with the row number and reason, and ignores blank rows', () => {
    const { parties, skipped } = parsePartySheet(sheet([
      H,
      ['Good', '', '', '', '', '', '', '', '', ''],
      ['', 'Customer', '', '', '', '', '', '', '', ''],
      [],
      ['Bad GSTIN', '', '', '', '27AAPFU0939F1ZW', '', '', '', '', ''],
      ['Bad email', '', '', 'not-an-email', '', '', '', '', '', ''],
      ['Negative', '', '', '', '', '', '', '-5', '', ''],
    ]))
    expect(parties.map((p) => p.data.name)).toEqual(['Good'])
    expect(skipped.map((s) => s.row)).toEqual([3, 5, 6, 7])
    expect(skipped[1].reason).toMatch(/GSTIN/)
  })

  it('finds the header under title rows, accepts alias headers, and rejects files without a name column', () => {
    expect(parsePartySheet(sheet([['My parties'], [], ['Customer Name', 'Mobile'], ['Asha', '9000000000']])).parties[0])
      .toMatchObject({ row: 4, data: { name: 'Asha', phone: '9000000000' } })
    expect(() => parsePartySheet(sheet([['Foo'], [1]]))).toThrow(/Party Name/)
  })

  it('round-trips its own template', () => {
    const r = parsePartySheet(buildPartyTemplate())
    expect(r.parties).toEqual([])
    expect(r.skipped).toEqual([])
  })
})
