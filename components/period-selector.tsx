'use client'

import { useRouter, usePathname, useSearchParams } from 'next/navigation'
import { Input } from './ui'
import { cn } from '@/lib/utils'
import {
  PERIOD_COOKIE, PRESETS, encodePeriodCookie, parsePeriod, presetOf, presetPeriod, parseISODate, type Period,
} from '@/lib/period-range'

interface PeriodSelectorProps {
  /** The period the page resolved (inclusive YYYY-MM-DD). */
  from: string
  to: string
  /** Today in IST, from the server, so presets don't depend on the browser's time zone. */
  today: string
  /** Report as of one date (balance sheet): the custom picker shows only the end date. */
  single?: boolean
  className?: string
  children?: React.ReactNode
}

const fmt = (s: string) =>
  (parseISODate(s) as Date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

/**
 * The one date control for every dated report. Applies on change, writes inclusive `from`/`to` to
 * the URL and remembers the choice in a cookie so the next report opens on the same period.
 */
export function PeriodSelector({ from, to, today, single, className, children }: PeriodSelectorProps) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const active = presetOf({ from, to }, parseISODate(today) as Date)

  function apply(p: Period) {
    try {
      document.cookie = `${PERIOD_COOKIE}=${encodePeriodCookie(p)}; path=/; max-age=31536000; samesite=lax`
    } catch { /* cookies blocked: the URL still carries the period */ }
    const sp = new URLSearchParams(searchParams.toString())
    for (const k of ['month', 'asOf', 'page', 'preview']) sp.delete(k)
    sp.set('from', p.from)
    sp.set('to', p.to)
    router.replace(`${pathname}?${sp.toString()}`, { scroll: false })
  }

  const setDate = (which: 'from' | 'to', value: string) => {
    const next = parsePeriod(which === 'from' ? value : from, which === 'to' ? value : to)
    if (next) apply(next)
  }

  return (
    <div className={cn('flex flex-wrap items-end gap-x-4 gap-y-3', className)}>
      <div role="group" aria-label="Period" className="flex flex-wrap gap-1.5">
        {PRESETS.map((p) => (
          <button
            key={p.key}
            type="button"
            aria-pressed={active === p.key}
            onClick={() => apply(presetPeriod(p.key, parseISODate(today) as Date))}
            className={cn(
              'h-8 rounded-md border px-3 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-brand',
              active === p.key ? 'border-brand bg-brand-tint font-medium text-brand' : 'border-line bg-surface text-ink hover:bg-canvas',
            )}
          >
            {p.label}
          </button>
        ))}
        <span
          aria-current={active === 'custom' ? 'true' : undefined}
          className={cn('inline-flex h-8 items-center rounded-md border px-3 text-sm',
            active === 'custom' ? 'border-brand bg-brand-tint font-medium text-brand' : 'border-line text-muted')}
        >
          Custom
        </span>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        {!single && (
          <label className="grid gap-0.5 text-xs text-muted">
            From
            <Input type="date" value={from} max={to} onChange={(e) => setDate('from', e.target.value)} className="h-8 w-40" />
          </label>
        )}
        <label className="grid gap-0.5 text-xs text-muted">
          {single ? 'As of' : 'To'}
          <Input type="date" value={to} min={single ? undefined : from} onChange={(e) => setDate('to', e.target.value)} className="h-8 w-40" />
        </label>
      </div>
      <p className="basis-full text-xs text-muted">
        {single ? `As of the end of ${fmt(to)}` : `${fmt(from)} – ${fmt(to)} (both days included)`}
      </p>
      {children}
    </div>
  )
}
