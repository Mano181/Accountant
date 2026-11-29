import Decimal from 'decimal.js'

export type DepreciationMethod = 'WDV' | 'SLM'

export interface DepreciableAsset {
  date: Date // bought on
  cost: Decimal.Value
  ratePct: Decimal.Value // per year
  method: DepreciationMethod
}

/** The Indian financial year (April to March) a date falls in, as the calendar year it starts. */
export function fyStartYear(date: Date): number {
  return date.getUTCMonth() >= 3 ? date.getUTCFullYear() : date.getUTCFullYear() - 1
}

/** "2026-27" for the year starting April 2026. */
export function fyPeriod(startYear: number): string {
  return `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`
}

/** Last day of that financial year (31 March), as UTC midnight. */
export function fyEnd(startYear: number): Date {
  return new Date(Date.UTC(startYear + 1, 2, 31))
}

const DAY = 86_400_000
const daysInFy = (startYear: number) => Math.round((Date.UTC(startYear + 1, 3, 1) - Date.UTC(startYear, 3, 1)) / DAY)

/**
 * Depreciation for one financial year. In the year of purchase only the days from the purchase date
 * (inclusive) to the end of the year count. WDV is a percentage of the value left at the start of
 * the year; SLM is a percentage of cost. An asset never depreciates below zero. Each year is rounded
 * to the paisa, so the next year starts from what was actually posted.
 */
export function assetDepreciation(asset: DepreciableAsset, year: number): Decimal {
  const first = fyStartYear(asset.date)
  if (year < first) return new Decimal(0)
  const cost = new Decimal(asset.cost)
  const rate = new Decimal(asset.ratePct).div(100)

  let accumulated = new Decimal(0)
  let thisYear = new Decimal(0)
  for (let y = first; y <= year; y++) {
    const days = y === first ? Math.round((Date.UTC(y + 1, 3, 1) - asset.date.getTime()) / DAY) : daysInFy(y)
    const fraction = new Decimal(days).div(daysInFy(y))
    const base = asset.method === 'WDV' ? cost.minus(accumulated) : cost
    const wanted = base.times(rate).times(fraction).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
    thisYear = Decimal.min(wanted, cost.minus(accumulated)).toDecimalPlaces(2)
    if (thisYear.isNegative()) thisYear = new Decimal(0)
    accumulated = accumulated.plus(thisYear)
  }
  return thisYear
}

/** Everything depreciated up to and including the given financial year. */
export function accumulatedDepreciation(asset: DepreciableAsset, throughYear: number): Decimal {
  let total = new Decimal(0)
  for (let y = fyStartYear(asset.date); y <= throughYear; y++) total = total.plus(assetDepreciation(asset, y))
  return total
}
