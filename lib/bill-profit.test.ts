import { describe, expect, it } from 'vitest'
import { billProfit, unitCost } from './bill-profit'

describe('unitCost', () => {
  it('uses the average cost, then the purchase price, else nothing', () => {
    expect(unitCost({ avgCost: '90.5', purchasePrice: '80' })).toBe('90.5')
    expect(unitCost({ avgCost: '0', purchasePrice: '80' })).toBe('80')
    expect(unitCost({ avgCost: null, purchasePrice: '0' })).toBe('')
  })
})
describe('billProfit', () => {
  it('adds up lines with a known cost and counts the rest', () => {
    const p = billProfit([
      { taxable: '1000', qty: '10', cost: '80' },
      { taxable: '100', qty: '1', cost: '150' },
      { taxable: '500', qty: '1', cost: '' },
    ])
    expect(p.profit.toNumber()).toBe(150)
    expect(p.pct?.toFixed(1)).toBe('13.6')
    expect(p.unknown).toBe(1)
  })
  it('has no percentage without sales', () => {
    expect(billProfit([]).pct).toBeNull()
  })
})
