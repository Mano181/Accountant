'use client'

import { useRouter, usePathname, useSearchParams } from 'next/navigation'
import { useCallback } from 'react'
import { Input, Select } from './ui'
import { DATE_PRESETS, presetRange, matchPreset } from '@/lib/date-presets'
import { todayISTString } from '@/lib/dates'

interface StatusOption {
  value: string
  label: string
}

interface SearchBarProps {
  /** Placeholder text for the search input */
  placeholder?: string
  /** Status filter options. If omitted, no status select is shown. */
  statusOptions?: StatusOption[]
  /** Show a date-range filter (presets plus custom from/to). */
  dateRange?: boolean
  /** Label for the empty option of the status select. */
  allLabel?: string
}

export function SearchBar({ placeholder = 'Search…', statusOptions, dateRange, allLabel = 'All statuses' }: SearchBarProps) {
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
    (params: Record<string, string>) => {
      const sp = new URLSearchParams(searchParams.toString())
      for (const [k, v] of Object.entries(params)) {
        if (v) sp.set(k, v)
        else sp.delete(k)
      }
      sp.delete('page') // reset to page 1 on filter change
      const qs = sp.toString()
      router.push(qs ? `${pathname}?${qs}` : pathname)
    },
    [router, pathname, searchParams],
  )

  return (
    <div className="flex flex-wrap gap-2">
      <Input
        type="search"
        aria-label={placeholder}
        placeholder={placeholder}
        defaultValue={q}
        className="max-w-xs"
        data-search-input
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            navigate({ q: (e.target as HTMLInputElement).value })
          }
        }}
      />
      {statusOptions && (
        <Select
          aria-label="Filter"
          value={status}
          onChange={(e) => navigate({ status: e.target.value })}
          className="w-36"
        >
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
    </div>
  )
}
