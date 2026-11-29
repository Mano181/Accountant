import { describe, it, expect } from 'vitest'
import { presetRange, matchPreset } from './date-presets'

describe('presetRange', () => {
  it('this month and last month', () => {
    expect(presetRange('this-month', '2026-02-10')).toEqual({ from: '2026-02-01', to: '2026-02-28' })
    expect(presetRange('last-month', '2026-01-05')).toEqual({ from: '2025-12-01', to: '2025-12-31' })
  })
  it('financial year starts in April', () => {
    expect(presetRange('this-fy', '2026-11-29')).toEqual({ from: '2026-04-01', to: '2027-03-31' })
    expect(presetRange('this-fy', '2027-02-01')).toEqual({ from: '2026-04-01', to: '2027-03-31' })
  })
  it('matches a preset back', () => {
    expect(matchPreset('2026-11-29', '2026-11-29', '2026-11-29')).toBe('today')
    expect(matchPreset('2026-01-01', '2026-01-02', '2026-11-29')).toBeUndefined()
  })
})
