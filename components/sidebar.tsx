'use client'

import Link from 'next/link'
import { ChevronDown, Pin, PinOff } from 'lucide-react'
import { useEffect, useState } from 'react'
import { cn } from '@/lib/utils'
import type { NavGroup, NavItem } from './nav-config'

const PINNED_KEY = 'nav-pinned'
const COLLAPSED_KEY = 'nav-collapsed'

function readList(key: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '[]')
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

function writeList(key: string, list: string[]) {
  try {
    localStorage.setItem(key, JSON.stringify(list))
  } catch {
    // storage unavailable: the choice just won't be remembered
  }
}

export function Sidebar({
  groups,
  isActive,
}: {
  groups: NavGroup[]
  isActive: (href: string) => boolean
}) {
  const [pinned, setPinned] = useState<string[]>([])
  const [collapsed, setCollapsed] = useState<string[]>([])

  useEffect(() => {
    setPinned(readList(PINNED_KEY))
    setCollapsed(readList(COLLAPSED_KEY))
  }, [])

  function togglePin(href: string) {
    const next = pinned.includes(href) ? pinned.filter((h) => h !== href) : [...pinned, href]
    setPinned(next)
    writeList(PINNED_KEY, next)
  }

  function toggleGroup(key: string) {
    const next = collapsed.includes(key) ? collapsed.filter((k) => k !== key) : [...collapsed, key]
    setCollapsed(next)
    writeList(COLLAPSED_KEY, next)
  }

  const allItems = groups.flatMap((g) => g.items)
  const pinnedItems = pinned
    .map((h) => allItems.find((i) => i.href === h))
    .filter((i): i is NavItem => Boolean(i))

  function renderItem(item: NavItem, keyPrefix: string) {
    const active = isActive(item.href)
    const isPinned = pinned.includes(item.href)
    return (
      <li key={keyPrefix + item.href} className="group relative">
        <Link
          href={item.href}
          aria-current={active ? 'page' : undefined}
          className={cn(
            'relative flex items-center gap-2.5 rounded-md py-1.5 pl-3 pr-8 text-sm transition-colors',
            active
              ? 'bg-brand-tint font-medium text-brand-dark'
              : 'text-muted hover:bg-canvas hover:text-ink',
          )}
        >
          {active && (
            <span aria-hidden className="absolute inset-y-1 left-0 w-0.5 rounded-full bg-brand" />
          )}
          <item.icon className="h-4 w-4 shrink-0" />
          <span className="truncate">{item.label}</span>
        </Link>
        <button
          type="button"
          onClick={() => togglePin(item.href)}
          aria-label={isPinned ? `Unpin ${item.label}` : `Pin ${item.label}`}
          aria-pressed={isPinned}
          className="absolute right-1 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded text-muted opacity-0 hover:bg-line hover:text-ink focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-brand group-hover:opacity-100"
        >
          {isPinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
        </button>
      </li>
    )
  }

  return (
    <nav
      aria-label="Sidebar"
      className="no-print hidden w-56 shrink-0 overflow-y-auto border-r border-line bg-sidebar md:block"
    >
      <div className="space-y-3 p-2">
        {pinnedItems.length > 0 && (
          <div>
            <p className="mb-1 px-3 text-xs font-medium tracking-wide text-muted">Pinned</p>
            <ul className="space-y-0.5">{pinnedItems.map((i) => renderItem(i, 'pin:'))}</ul>
          </div>
        )}
        {groups.map((group) => {
          const open = !group.label || !collapsed.includes(group.key)
          return (
            <div key={group.key}>
              {group.label && (
                <button
                  type="button"
                  onClick={() => toggleGroup(group.key)}
                  aria-expanded={open}
                  className="mb-1 flex w-full items-center justify-between rounded px-3 text-xs font-medium tracking-wide text-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-brand"
                >
                  {group.label}
                  <ChevronDown
                    className={cn('h-3.5 w-3.5 transition-transform', !open && '-rotate-90')}
                    aria-hidden
                  />
                </button>
              )}
              {open && <ul className="space-y-0.5">{group.items.map((i) => renderItem(i, ''))}</ul>}
            </div>
          )
        })}
      </div>
    </nav>
  )
}
