import { cookies } from 'next/headers'
import { todayISTString } from '@/lib/dates'
import { PERIOD_COOKIE, exclusiveEnd, gstrMonth, parsePeriod, resolvePeriod, parseISODate, type Period } from '@/lib/period-range'

/**
 * The period a dated report page should show: valid `from`/`to` in the URL (inclusive), else the
 * last period chosen on any report (cookie), else the report's own default. `fromDate`/`toExclusive`
 * are UTC-midnight Dates ready for libs that take [from, to).
 */
export async function reportPeriod(sp: { from?: string; to?: string }, fallback: Period) {
  const cookie = (await cookies()).get(PERIOD_COOKIE)?.value
  const { period, source } = resolvePeriod({ from: sp.from, to: sp.to, cookie, fallback })
  return {
    period,
    source,
    today: todayISTString(),
    fromDate: parseISODate(period.from) as Date,
    toDate: parseISODate(period.to) as Date,
    toExclusive: exclusiveEnd(period.to),
  }
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/

/**
 * For month-based returns (GSTR-1, GSTR-3B): the same `from`/`to` params, narrowed to one calendar
 * month (the month of `from`; `exact` is false when the range was not one whole month). The old
 * `?month=YYYY-MM` param still works and wins when present.
 */
export async function reportMonth(sp: { from?: string; to?: string; month?: string }, fallback: Period) {
  if (sp.month && MONTH.test(sp.month)) {
    const [y, m] = sp.month.split('-').map(Number)
    const period = {
      from: `${sp.month}-01`,
      to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10),
    }
    return { period, month: sp.month, exact: true, today: todayISTString() }
  }
  const { period, today } = await reportPeriod(sp, fallback)
  return { period, ...gstrMonth(period), today }
}

/**
 * For "as of" reports (balance sheet): the end date is `to`, inclusive. A lone `to` or the old
 * `?asOf=` date also works; the selector still gets a from/to pair to show.
 */
export async function reportAsOf(sp: { from?: string; to?: string; asOf?: string }, fallback: Period) {
  const loneStr = sp.to ?? sp.asOf
  const given = parsePeriod(sp.from, sp.to)
  const period = given
    ? given
    : parseISODate(loneStr)
      ? { from: loneStr as string, to: loneStr as string }
      : (await reportPeriod({}, fallback)).period
  return { period, today: todayISTString(), asOfExclusive: exclusiveEnd(period.to) }
}
