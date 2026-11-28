/**
 * India-time date helpers. The app stores dates as UTC midnight of the calendar date
 * (invariant 10), so "today" must be the calendar date in Asia/Kolkata, not in UTC —
 * otherwise a sale made between 00:00 and 05:30 IST lands on the previous day.
 */
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000

/** Today's calendar date in IST, as UTC midnight. */
export function todayIST(now: Date = new Date()): Date {
  const ist = new Date(now.getTime() + IST_OFFSET_MS)
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()))
}

/** Today's calendar date in IST as YYYY-MM-DD (for <input type="date"> defaults). */
export function todayISTString(now: Date = new Date()): string {
  return todayIST(now).toISOString().slice(0, 10)
}

/** [start, end) of the current IST calendar month, as UTC-midnight dates. */
export function istMonthRange(now: Date = new Date()): { start: Date; end: Date } {
  const t = todayIST(now)
  return {
    start: new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 1)),
    end: new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 1)),
  }
}
