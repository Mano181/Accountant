import { describe, it, expect } from 'vitest'
import {
  presetPeriod, presetOf, parsePeriod, exclusiveEnd, inclusiveEnd, resolvePeriod,
  gstrMonth, monthBuckets, encodePeriodCookie, decodePeriodCookie, fyOfMonth,
} from './period-range'

const d = (s: string) => new Date(`${s}T00:00:00Z`)

describe('presets', () => {
  it('this and last month, including year and leap-year edges', () => {
    expect(presetPeriod('this-month', d('2026-12-05'))).toEqual({ from: '2026-12-01', to: '2026-12-31' })
    expect(presetPeriod('last-month', d('2026-01-10'))).toEqual({ from: '2025-12-01', to: '2025-12-31' })
    expect(presetPeriod('last-month', d('2024-03-01'))).toEqual({ from: '2024-02-01', to: '2024-02-29' })
  })
  it('FY quarters follow Apr–Mar', () => {
    expect(presetPeriod('this-quarter', d('2026-04-01'))).toEqual({ from: '2026-04-01', to: '2026-06-30' })
    expect(presetPeriod('this-quarter', d('2026-12-05'))).toEqual({ from: '2026-10-01', to: '2026-12-31' })
    expect(presetPeriod('this-quarter', d('2027-02-15'))).toEqual({ from: '2027-01-01', to: '2027-03-31' })
  })
  it('FY boundaries on 31 Mar and 1 Apr', () => {
    expect(presetPeriod('this-fy', d('2027-03-31'))).toEqual({ from: '2026-04-01', to: '2027-03-31' })
    expect(presetPeriod('this-fy', d('2027-04-01'))).toEqual({ from: '2027-04-01', to: '2028-03-31' })
    expect(presetPeriod('last-fy', d('2026-12-05'))).toEqual({ from: '2025-04-01', to: '2026-03-31' })
    expect(presetPeriod('last-fy', d('2027-01-05'))).toEqual({ from: '2025-04-01', to: '2026-03-31' })
  })
  it('detects the preset a period equals', () => {
    const today = d('2026-12-05')
    expect(presetOf({ from: '2026-04-01', to: '2027-03-31' }, today)).toBe('this-fy')
    expect(presetOf({ from: '2026-04-01', to: '2027-03-30' }, today)).toBe('custom')
  })
})

describe('inclusive and exclusive ends', () => {
  it('converts both ways across month and year ends', () => {
    expect(exclusiveEnd('2027-03-31').toISOString().slice(0, 10)).toBe('2027-04-01')
    expect(exclusiveEnd('2026-12-31').toISOString().slice(0, 10)).toBe('2027-01-01')
    expect(exclusiveEnd('2024-02-28').toISOString().slice(0, 10)).toBe('2024-02-29')
    expect(inclusiveEnd(d('2027-04-01'))).toBe('2027-03-31')
  })
})

describe('parse and resolve', () => {
  it('rejects bad or reversed ranges', () => {
    expect(parsePeriod('2026-02-30', '2026-03-01')).toBeNull()
    expect(parsePeriod('2026-04-02', '2026-04-01')).toBeNull()
    expect(parsePeriod('x', undefined)).toBeNull()
    expect(parsePeriod('2026-04-01', '2026-04-01')).toEqual({ from: '2026-04-01', to: '2026-04-01' })
  })
  it('prefers URL, then cookie, then the default', () => {
    const fallback = { from: '2026-04-01', to: '2027-03-31' }
    const cookie = encodePeriodCookie({ from: '2026-11-01', to: '2026-11-30' })
    expect(resolvePeriod({ from: '2026-12-01', to: '2026-12-31', cookie, fallback }).source).toBe('url')
    expect(resolvePeriod({ cookie, fallback })).toEqual({ period: { from: '2026-11-01', to: '2026-11-30' }, source: 'cookie' })
    expect(resolvePeriod({ from: 'bad', cookie: 'junk', fallback })).toEqual({ period: fallback, source: 'default' })
    expect(decodePeriodCookie('2026-11-01_2026-11-30')).toEqual({ from: '2026-11-01', to: '2026-11-30' })
  })
})

describe('GSTR month', () => {
  it('is exact for one whole month', () => {
    expect(gstrMonth({ from: '2026-11-01', to: '2026-11-30' })).toEqual({ month: '2026-11', exact: true })
    expect(gstrMonth({ from: '2024-02-01', to: '2024-02-29' })).toEqual({ month: '2024-02', exact: true })
  })
  it('falls back to the month of from when it is not', () => {
    expect(gstrMonth({ from: '2026-04-01', to: '2027-03-31' })).toEqual({ month: '2026-04', exact: false })
    expect(gstrMonth({ from: '2026-11-05', to: '2026-11-30' })).toEqual({ month: '2026-11', exact: false })
  })
})

describe('month buckets', () => {
  it('clips the first and last month and ends exclusive', () => {
    const b = monthBuckets({ from: '2026-11-15', to: '2027-01-10' })
    expect(b.map((x) => x.key)).toEqual(['2026-11', '2026-12', '2027-01'])
    expect(b[0].start.toISOString().slice(0, 10)).toBe('2026-11-15')
    expect(b[2].end.toISOString().slice(0, 10)).toBe('2027-01-11')
    expect(b[1].label).toBe('Dec 26')
  })
  it('keeps only the last 12 months', () => {
    const b = monthBuckets({ from: '2020-04-01', to: '2027-03-31' })
    expect(b).toHaveLength(12)
    expect(b[11].key).toBe('2027-03')
  })
  it('labels the financial year', () => {
    expect(fyOfMonth(2027, 2)).toBe('FY 2026–27')
    expect(fyOfMonth(2027, 3)).toBe('FY 2027–28')
  })
})
