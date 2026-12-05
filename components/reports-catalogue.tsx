'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { Star } from 'lucide-react'
import { Card, Input } from './ui'
import { cn } from '@/lib/utils'

interface ReportEntry { label: string; href: string; description: string }
interface ReportGroup { label: string; items: ReportEntry[] }

const KEY = 'report-favourites'

function load(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []
  } catch {
    return []
  }
}

/** The searchable list of reports, with a star on each to pin it to a Favourites group on top. */
export function ReportsCatalogue({ groups }: { groups: ReportGroup[] }) {
  const [query, setQuery] = useState('')
  const [favourites, setFavourites] = useState<string[]>([])

  useEffect(() => { setFavourites(load()) }, [])

  function toggle(href: string) {
    const next = favourites.includes(href) ? favourites.filter((h) => h !== href) : [...favourites, href]
    setFavourites(next)
    try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* storage unavailable: stars last for this visit only */ }
  }

  const q = query.trim().toLowerCase()
  const visible = useMemo(() => {
    const match = (r: ReportEntry, g: string) => !q || `${r.label} ${r.description} ${g}`.toLowerCase().includes(q)
    const filtered = groups
      .map((g) => ({ label: g.label, items: g.items.filter((r) => match(r, g.label)) }))
      .filter((g) => g.items.length > 0)
    const all = groups.flatMap((g) => g.items)
    const favItems = favourites
      .map((h) => all.find((r) => r.href === h))
      .filter((r): r is ReportEntry => !!r && match(r, ''))
    return favItems.length > 0 ? [{ label: 'Favourites', items: favItems }, ...filtered] : filtered
  }, [groups, favourites, q])

  return (
    <div className="grid gap-6">
      <Input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search reports…"
        aria-label="Search reports"
        className="max-w-sm"
      />
      {visible.length === 0 && <p className="text-sm text-muted">No report matches “{query}”.</p>}
      {visible.map((group) => (
        <section key={group.label} aria-labelledby={`rg-${group.label}`}>
          <h2 id={`rg-${group.label}`} className="mb-2 text-sm font-semibold text-muted">{group.label}</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {group.items.map((r) => {
              const starred = favourites.includes(r.href)
              return (
                <div key={`${group.label}-${r.href}`} className="relative">
                  <Link href={r.href} className="block rounded-lg focus-visible:outline-2 focus-visible:outline-brand">
                    <Card className="h-full p-4 pr-11 transition-colors hover:border-brand">
                      <p className="text-sm font-semibold">{r.label}</p>
                      <p className="mt-0.5 text-xs text-muted">{r.description}</p>
                    </Card>
                  </Link>
                  <button
                    type="button"
                    onClick={() => toggle(r.href)}
                    aria-pressed={starred}
                    aria-label={starred ? `Remove ${r.label} from favourites` : `Add ${r.label} to favourites`}
                    className="absolute right-2 top-2 grid h-8 w-8 place-items-center rounded-md text-muted hover:bg-canvas focus-visible:outline-2 focus-visible:outline-brand"
                  >
                    <Star className={cn('h-4 w-4', starred && 'fill-brand text-brand')} aria-hidden="true" />
                  </button>
                </div>
              )
            })}
          </div>
        </section>
      ))}
    </div>
  )
}
