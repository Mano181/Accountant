import { profitAndLoss } from '@/lib/reports'
import { cashFlow } from '@/lib/ledger-reports'
import { salesMargins } from '@/lib/margins'
import { monthBuckets, parseISODate, fyOfMonth, type MonthBucket, type Period } from '@/lib/period-range'
import type { ChartRow } from '@/components/charts'

/** Chart rows are plain numbers for plotting only; every figure comes from the report's own lib. */
const num = (d: { toNumber(): number }) => d.toNumber()

function rowBase(b: MonthBucket): ChartRow {
  const d = parseISODate(`${b.key}-01`) as Date
  const title = `${d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })} · ${fyOfMonth(d.getUTCFullYear(), d.getUTCMonth())}`
  return { label: b.label, title }
}

/** Net revenue and net profit per month (at most 12), each from profitAndLoss for that month. */
export async function plTrend(businessId: string, period: Period): Promise<ChartRow[]> {
  const buckets = monthBuckets(period)
  const pls = await Promise.all(buckets.map((b) => profitAndLoss(businessId, b.start, b.end)))
  return buckets.map((b, i) => ({ ...rowBase(b), revenue: num(pls[i].netRevenue), profit: num(pls[i].netProfit) }))
}

/** Sales and profit per month, from salesMargins (the report's own function). */
export async function marginsTrend(businessId: string, period: Period): Promise<ChartRow[]> {
  const buckets = monthBuckets(period)
  const per = await Promise.all(buckets.map((b) => salesMargins(businessId, b.start, b.end, 'customer')))
  return buckets.map((b, i) => ({
    ...rowBase(b),
    sales: per[i].reduce((t, r) => t + num(r.revenue), 0),
    profit: per[i].reduce((t, r) => t + num(r.profit), 0),
  }))
}

/** Net cash change per month, from cashFlow. */
export async function cashFlowTrend(businessId: string, period: Period): Promise<ChartRow[]> {
  const buckets = monthBuckets(period)
  const flows = await Promise.all(buckets.map((b) => cashFlow(businessId, b.start, b.end)))
  return buckets.map((b, i) => ({ ...rowBase(b), net: num(flows[i].netChange) }))
}
