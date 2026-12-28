'use client'

import { useRouter, usePathname, useSearchParams } from 'next/navigation'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Input, Select, Tabs, TabsList, TabsTrigger } from './ui'
import { DATE_PRESETS, presetRange, matchPreset } from '@/lib/date-presets'
import { todayISTString } from '@/lib/dates'

interface StatusOption {
  value: string
  label: string
}

interface ListToolbarProps {
  placeholder?: string
  /** Status filter options, shown as tabs after "All". Omit for lists with no status. */
  statusOptions?: StatusOption[]
  /** Label of the first tab / empty option. */
  allLabel?: string
  /** Show the options as a dropdown instead of tabs (for long lists such as expense categories). */
  statusAsSelect?: boolean
  /** Show a date-range filter (presets plus custom from/to). */
  dateRange?: boolean
  /** Total rows matching the current filters. */
  count?: number
  /** Extra filters, rendered after the search box. */
  children?: React.ReactNode
}

/**
 * The one filter bar for every list: status tabs, a debounced search box (no Enter needed),
 * a date preset and a results count. All state lives in the URL (`q`, `status`, `from`, `to`),
 * so exports and pagination that read those params keep working.
 */
export function ListToolbar({
  placeholder = 'Search…',
  statusOptions,
  allLabel = 'All',
  statusAsSelect,
  dateRange,
  count,
  children,
}: ListToolbarProps) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()

  const q = searchParams.get('q') ?? ''
  const status = searchParams.get('status') ?? ''
  const from = searchParams.get('from') ?? ''
  const to = searchParams.get('to') ?? ''
  const today = todayISTString()
  const preset = from || to ? (matchPreset(from, to, today) ?? 'custom') : ''

  const navigate = useCallback(
    (params: Record<string, string>, replace = false) => {
      const sp = new URLSearchParams(searchParams.toString())
      for (const [k, v] of Object.entries(params)) {
        if (v) sp.set(k, v)
        else sp.delete(k)
      }
      sp.delete('page') // back to page 1 on any filter change
      sp.delete('preview')
      const qs = sp.toString()
      const url = qs ? `${pathname}?${qs}` : pathname
      if (replace) router.replace(url)
      else router.push(url)
    },
    [router, pathname, searchParams],
  )

  // Debounced search: wait 300 ms after the last keystroke, then update the URL.
  const [text, setText] = useState(q)
  const latest = useRef({ q, navigate })
  latest.current = { q, navigate }
  useEffect(() => {
    const t = text.trim()
    if (t === latest.current.q) return
    const id = setTimeout(() => latest.current.navigate({ q: t }, true), 300)
    return () => clearTimeout(id)
  }, [text])
  // Follow the URL when it changes elsewhere (back button, "clear filters").
  useEffect(() => setText(q), [q])

  return (
    <div className="grid gap-3">
      {statusOptions && !statusAsSelect && (
        <Tabs value={status} onValueChange={(v) => navigate({ status: v })} activationMode="manual">
          <TabsList aria-label="Filter by status">
            <TabsTrigger value="">{allLabel}</TabsTrigger>
            {statusOptions.map((o) => (
              <TabsTrigger key={o.value} value={o.value}>{o.label}</TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          aria-label="Search"
          placeholder={placeholder}
          value={text}
          className="max-w-xs"
          data-search-input
          onChange={(e) => setText(e.target.value)}
        />
        {statusOptions && statusAsSelect && (
          <Select aria-label="Filter" value={status} onChange={(e) => navigate({ status: e.target.value })} className="w-44">
            <option value="">{allLabel}</option>
            {statusOptions.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </Select>
        )}
        {dateRange && (
          <>
            <Select
              aria-label="Date range"
              value={preset}
              onChange={(e) => {
                const v = e.target.value
                if (!v) navigate({ from: '', to: '' })
                else if (v === 'custom') navigate({ from: from || today, to: to || today })
                else navigate(presetRange(v as (typeof DATE_PRESETS)[number]['value'], today))
              }}
              className="w-44"
            >
              <option value="">All dates</option>
              {DATE_PRESETS.map((p) => (
                <option key={p.value} value={p.value}>{p.label}</option>
              ))}
              <option value="custom">Custom range…</option>
            </Select>
            {preset === 'custom' && (
              <>
                <Input type="date" aria-label="From date" value={from} onChange={(e) => navigate({ from: e.target.value })} className="w-40" />
                <Input type="date" aria-label="To date" value={to} onChange={(e) => navigate({ to: e.target.value })} className="w-40" />
              </>
            )}
          </>
        )}
        {children}
        {count !== undefined && (
          <span className="ml-auto text-sm text-muted" aria-live="polite">
            {count.toLocaleString('en-IN')} {count === 1 ? 'result' : 'results'}
          </span>
        )}
      </div>
    </div>
  )
}

/** A dropdown filter kept in the URL under `param`, for a list's own extra filters. */
export function ParamSelect({ param, label, allLabel, options }: {
  param: string
  label: string
  allLabel: string
  options: StatusOption[]
}) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  return (
    <Select
      aria-label={label}
      value={searchParams.get(param) ?? ''}
      className="w-44"
      onChange={(e) => {
        const sp = new URLSearchParams(searchParams.toString())
        if (e.target.value) sp.set(param, e.target.value)
        else sp.delete(param)
        sp.delete('page')
        router.push(sp.size ? `${pathname}?${sp}` : pathname)
      }}
    >
      <option value="">{allLabel}</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>{o.label}</option>
      ))}
    </Select>
  )
}
