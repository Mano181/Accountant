'use client'

import { useRouter, usePathname, useSearchParams } from 'next/navigation'
import { useCallback } from 'react'
import { Input, Select } from './ui'

interface StatusOption {
  value: string
  label: string
}

interface SearchBarProps {
  /** Placeholder text for the search input */
  placeholder?: string
  /** Status filter options. If omitted, no status select is shown. */
  statusOptions?: StatusOption[]
}

export function SearchBar({ placeholder = 'Search…', statusOptions }: SearchBarProps) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()

  const q = searchParams.get('q') ?? ''
  const status = searchParams.get('status') ?? ''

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
    <div className="flex gap-2">
      <Input
        type="search"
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
          value={status}
          onChange={(e) => navigate({ status: e.target.value })}
          className="w-36"
        >
          <option value="">All statuses</option>
          {statusOptions.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </Select>
      )}
    </div>
  )
}
