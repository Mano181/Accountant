export type DatePreset = 'today' | 'this-month' | 'last-month' | 'this-fy'

export const DATE_PRESETS: { value: DatePreset; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: 'this-month', label: 'This month' },
  { value: 'last-month', label: 'Last month' },
  { value: 'this-fy', label: 'This financial year' },
]

const pad = (n: number) => String(n).padStart(2, '0')
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate()

/** from/to (YYYY-MM-DD, inclusive) for a preset, given today's IST date as YYYY-MM-DD. */
export function presetRange(preset: DatePreset, today: string): { from: string; to: string } {
  const y = Number(today.slice(0, 4))
  const m = Number(today.slice(5, 7))
  switch (preset) {
    case 'today':
      return { from: today, to: today }
    case 'this-month':
      return { from: ymd(y, m, 1), to: ymd(y, m, lastDay(y, m)) }
    case 'last-month': {
      const py = m === 1 ? y - 1 : y
      const pm = m === 1 ? 12 : m - 1
      return { from: ymd(py, pm, 1), to: ymd(py, pm, lastDay(py, pm)) }
    }
    case 'this-fy': {
      const fy = m >= 4 ? y : y - 1
      return { from: ymd(fy, 4, 1), to: ymd(fy + 1, 3, 31) }
    }
  }
}

/** The preset whose range equals from/to, if any. */
export function matchPreset(from: string, to: string, today: string): DatePreset | undefined {
  return DATE_PRESETS.find((p) => {
    const r = presetRange(p.value, today)
    return r.from === from && r.to === to
  })?.value
}
