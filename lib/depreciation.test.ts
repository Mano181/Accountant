import { describe, it, expect } from 'vitest'
import { assetDepreciation, accumulatedDepreciation, fyStartYear, fyPeriod } from './depreciation'

const d = (s: string) => new Date(`${s}T00:00:00Z`)

describe('depreciation', () => {
  it('financial year labels', () => {
    expect(fyStartYear(d('2027-03-31'))).toBe(2026)
    expect(fyStartYear(d('2026-04-01'))).toBe(2026)
    expect(fyPeriod(2026)).toBe('2026-27')
    expect(fyPeriod(2099)).toBe('2099-00')
  })

  it('WDV: a full year on the value left', () => {
    const a = { date: d('2026-04-01'), cost: 100000, ratePct: 15, method: 'WDV' as const }
    expect(assetDepreciation(a, 2026).toNumber()).toBe(15000)
    expect(assetDepreciation(a, 2027).toNumber()).toBe(12750) // 85,000 x 15%
    expect(accumulatedDepreciation(a, 2027).toNumber()).toBe(27750)
  })

  it('SLM: the same amount each year, never more than the cost', () => {
    const a = { date: d('2026-04-01'), cost: 1000, ratePct: 40, method: 'SLM' as const }
    expect([2026, 2027, 2028, 2029].map((y) => assetDepreciation(a, y).toNumber())).toEqual([400, 400, 200, 0])
  })

  it('the year of purchase counts only the days owned', () => {
    // bought 1 October: 182 of 365 days in FY 2026-27
    const a = { date: d('2026-10-01'), cost: 36500, ratePct: 10, method: 'WDV' as const }
    expect(assetDepreciation(a, 2026).toNumber()).toBe(1820)
    expect(assetDepreciation(a, 2025).toNumber()).toBe(0)
  })
})
