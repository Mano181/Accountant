import Decimal from 'decimal.js'

type Num = { toString(): string } | null | undefined

/** What one unit costs the shop today: the stock's average cost, else the last purchase price, else '' (not known). */
export function unitCost(item: { avgCost: Num; purchasePrice: Num }): string {
  for (const v of [item.avgCost, item.purchasePrice]) {
    if (v != null && new Decimal(v.toString()).greaterThan(0)) return new Decimal(v.toString()).toString()
  }
  return ''
}

/** Profit before GST on the lines whose cost is known; `unknown` counts the others, which are left out. */
export function billProfit(lines: { taxable: Decimal.Value; qty: Decimal.Value; cost: string }[]) {
  const known = lines.filter((l) => l.cost !== '')
  const sales = known.reduce((s, l) => s.plus(l.taxable), new Decimal(0))
  const cost = known.reduce((s, l) => s.plus(new Decimal(l.cost).times(l.qty)), new Decimal(0))
  const profit = sales.minus(cost).toDecimalPlaces(2)
  return { profit, pct: sales.greaterThan(0) ? profit.div(sales).times(100) : null, unknown: lines.length - known.length }
}
