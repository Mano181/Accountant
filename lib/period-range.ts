/**
 * Pure date logic for the shared report period selector. A period is an inclusive From–To pair of
 * YYYY-MM-DD strings (what the user sees and what the URL carries); libs that want an exclusive end
 * get `exclusiveEnd(to)`. Dates are UTC-midnight calendar dates, as everywhere in the app.
 * (The FY maths mirrors indianFYStart/End in lib/reports.ts, which can't be imported here without
 * pulling in the database client.)
 */
export interface Period { from: string; to: string }
export type PresetKey = 'this-month' | 'last-month' | 'this-quarter' | 'this-fy' | 'last-fy'

export const PERIOD_COOKIE = 'report_period'
export const PRESETS: { key: PresetKey; label: string }[] = [
  { key: 'this-month', label: 'This month' },
  { key: 'last-month', label: 'Last month' },
  { key: 'this-quarter', label: 'This quarter' },
  { key: 'this-fy', label: 'This FY' },
  { key: 'last-fy', label: 'Last FY' },
]

const DAY = 86_400_000
const DATE = /^\d{4}-\d{2}-\d{2}$/
const iso = (d: Date) => d.toISOString().slice(0, 10)
const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d))

/** A strictly valid YYYY-MM-DD as a UTC-midnight Date, else null. */
export function parseISODate(s?: string | null): Date | null {
  if (!s || !DATE.test(s)) return null
  const d = new Date(`${s}T00:00:00Z`)
  return Number.isNaN(d.getTime()) || iso(d) !== s ? null : d
}

/** Calendar month [first day, last day] containing the given month offset from `today`. */
function monthPeriod(today: Date, offset: number): Period {
  const y = today.getUTCFullYear(), m = today.getUTCMonth() + offset
  return { from: iso(utc(y, m, 1)), to: iso(utc(y, m + 1, 0)) }
}

function fyStartYear(d: Date): number {
  return d.getUTCMonth() >= 3 ? d.getUTCFullYear() : d.getUTCFullYear() - 1
}

export function presetPeriod(key: PresetKey, today: Date): Period {
  switch (key) {
    case 'this-month': return monthPeriod(today, 0)
    case 'last-month': return monthPeriod(today, -1)
    case 'this-quarter': {
      // Financial-year quarters: Apr–Jun, Jul–Sep, Oct–Dec, Jan–Mar
      const fy = fyStartYear(today)
      const q = Math.floor(((today.getUTCMonth() - 3 + 12) % 12) / 3)
      return { from: iso(utc(fy, 3 + q * 3, 1)), to: iso(utc(fy, 6 + q * 3, 0)) }
    }
    case 'this-fy': { const fy = fyStartYear(today); return { from: iso(utc(fy, 3, 1)), to: iso(utc(fy + 1, 3, 0)) } }
    case 'last-fy': { const fy = fyStartYear(today) - 1; return { from: iso(utc(fy, 3, 1)), to: iso(utc(fy + 1, 3, 0)) } }
  }
}

/** Which preset the period equals, or 'custom'. */
export function presetOf(p: Period, today: Date): PresetKey | 'custom' {
  for (const { key } of PRESETS) {
    const r = presetPeriod(key, today)
    if (r.from === p.from && r.to === p.to) return key
  }
  return 'custom'
}

/** Both dates valid and from <= to. */
export function parsePeriod(from?: string | null, to?: string | null): Period | null {
  const f = parseISODate(from), t = parseISODate(to)
  return f && t && f.getTime() <= t.getTime() ? { from: iso(f), to: iso(t) } : null
}

/** Exclusive end bound (the day after the inclusive `to`) for libs that take [from, to). */
export function exclusiveEnd(to: string): Date {
  return new Date((parseISODate(to) as Date).getTime() + DAY)
}

/** The inclusive end date, as YYYY-MM-DD, for an exclusive bound. */
export function inclusiveEnd(exclusive: Date): string {
  return iso(new Date(exclusive.getTime() - DAY))
}

export function encodePeriodCookie(p: Period): string { return `${p.from}_${p.to}` }
export function decodePeriodCookie(v?: string | null): Period | null {
  if (!v) return null
  const [from, to] = v.split('_')
  return parsePeriod(from, to)
}

/**
 * The period a report should use: valid URL params first, then the remembered cookie, then the
 * report's own default. `asOfFallback` lets a single-date report pass its own `to`.
 */
export function resolvePeriod(opts: {
  from?: string | null
  to?: string | null
  cookie?: string | null
  fallback: Period
}): { period: Period; source: 'url' | 'cookie' | 'default' } {
  const url = parsePeriod(opts.from, opts.to)
  if (url) return { period: url, source: 'url' }
  const remembered = decodePeriodCookie(opts.cookie)
  if (remembered) return { period: remembered, source: 'cookie' }
  return { period: opts.fallback, source: 'default' }
}

/**
 * The GST return month for a period. `exact` is false when the range is not one whole calendar
 * month; the month of `from` is used then.
 */
export function gstrMonth(p: Period): { month: string; exact: boolean } {
  const month = p.from.slice(0, 7)
  const m = monthPeriod(parseISODate(p.from) as Date, 0)
  return { month, exact: m.from === p.from && m.to === p.to }
}

export interface MonthBucket { key: string; label: string; start: Date; end: Date }

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "Apr 26" */
export function monthShortLabel(year: number, monthIndex: number): string {
  return `${MONTHS[monthIndex]} ${String(year).slice(2)}`
}

/** "FY 2026–27" for the financial year a calendar month falls in. */
export function fyOfMonth(year: number, monthIndex: number): string {
  const fy = monthIndex >= 3 ? year : year - 1
  return `FY ${fy}–${String(fy + 1).slice(2)}`
}

/**
 * Calendar-month buckets covering the period, the first and last clipped to it, as [start, end)
 * date pairs. Only the last `max` months are returned, to keep trend charts cheap.
 */
export function monthBuckets(p: Period, max = 12): MonthBucket[] {
  const from = parseISODate(p.from) as Date
  const endExcl = exclusiveEnd(p.to)
  const out: MonthBucket[] = []
  let cursor = utc(from.getUTCFullYear(), from.getUTCMonth(), 1)
  while (cursor.getTime() < endExcl.getTime()) {
    const next = utc(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1)
    out.push({
      key: iso(cursor).slice(0, 7),
      label: monthShortLabel(cursor.getUTCFullYear(), cursor.getUTCMonth()),
      start: cursor.getTime() < from.getTime() ? from : cursor,
      end: next.getTime() > endExcl.getTime() ? endExcl : next,
    })
    cursor = next
  }
  return out.slice(-max)
}
