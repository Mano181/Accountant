'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { MoreHorizontal, Plus, Search, ChevronDown, Check } from 'lucide-react'
import { useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import { switchBusinessAction } from '@/app/(app)/actions'
import { SignOutButton } from './sign-out-button'
import { stateLabel } from '@/lib/states'
import { clearPageCaches } from '@/lib/page-cache'
import type { ActiveBusiness } from '@/lib/tenant'
import { CommandPalette } from './command-palette'
import { ShortcutsSheet } from './shortcuts-sheet'
import { ThemeToggle } from './theme-toggle'
import { SyncIndicator } from './sync-indicator'
import { Sidebar } from './sidebar'
import { NAV_GROUPS, CREATE_ITEMS as ALL_CREATE_ITEMS, type NavItem } from './nav-config'
import {
  Button,
  Sheet,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLinkItem,
} from './ui'

interface AppShellProps {
  business: ActiveBusiness
  businesses: { id: string; name: string }[]
  role: 'OWNER' | 'STAFF'
  children: React.ReactNode
}

export function AppShell({ business, businesses, role, children }: AppShellProps) {
  const pathname = usePathname()
  const NAV_GROUPS_FOR_ROLE = NAV_GROUPS.map((g) => ({
    ...g,
    items: g.items.filter((i) => !i.ownerOnly || role === 'OWNER'),
  })).filter((g) => g.items.length > 0)
  const NAV_ITEMS = NAV_GROUPS_FOR_ROLE.flatMap((g) => g.items)
  // Phone bottom bar: the four things used all day, then "+" (create) and "More"
  const BOTTOM_HREFS = ['/dashboard', '/pos', '/invoices', '/parties']
  const BOTTOM_NAV_ITEMS = BOTTOM_HREFS.map((h) => NAV_ITEMS.find((i) => i.href === h)).filter(
    (i): i is NavItem => Boolean(i),
  )
  const MORE_ITEMS = NAV_ITEMS.filter((i) => !BOTTOM_HREFS.includes(i.href))
  const CREATE_ITEMS = ALL_CREATE_ITEMS.filter((i) => !i.ownerOnly || role === 'OWNER')
  const [moreOpen, setMoreOpen] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)

  const switchFormRef = useRef<HTMLFormElement>(null)
  const switchInputRef = useRef<HTMLInputElement>(null)
  const isFormPage = pathname.endsWith('/new') || pathname.endsWith('/edit')

  function isActive(href: string) {
    if (href === '/dashboard') return pathname === '/dashboard'
    return pathname === href || pathname.startsWith(href + '/')
  }

  return (
    <div className="flex min-h-full flex-1 flex-col">
      {/* Header */}
      <header className="no-print sticky top-0 z-40 flex h-14 items-center justify-between border-b border-line bg-surface px-4">
        <Link href="/dashboard" className="flex items-center gap-2 text-sm font-semibold tracking-tight">
          <span className="flex h-7 w-7 items-center justify-center rounded-md bg-brand text-sm font-bold text-brand-fg">A</span>
          <span className="hidden sm:inline">Accountant</span>
        </Link>

        <div className="flex items-center gap-1 sm:gap-3">
          {businesses.length > 1 ? (
            <form ref={switchFormRef} action={switchBusinessAction}>
              <input ref={switchInputRef} type="hidden" name="businessId" defaultValue={business.id} />
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    aria-label="Switch business"
                    className="flex h-11 max-w-[150px] items-center sm:max-w-[180px] gap-1.5 rounded-md border border-line bg-surface px-2.5 text-sm hover:bg-canvas focus-visible:outline-2 focus-visible:outline-brand sm:h-8"
                  >
                    <span className="truncate">{business.name}</span>
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  {businesses.map((b) => (
                    <DropdownMenuItem
                      key={b.id}
                      onSelect={() => {
                        if (b.id === business.id || !switchInputRef.current) return
                        switchInputRef.current.value = b.id
                        // Saved pages belong to the business being left
                        void clearPageCaches().then(() => switchFormRef.current?.requestSubmit())
                      }}
                    >
                      <span className="flex-1 truncate">{b.name}</span>
                      {b.id === business.id && <Check className="h-4 w-4 text-brand" aria-hidden />}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </form>
          ) : (
            <span className="max-w-[140px] truncate text-sm text-muted sm:max-w-none">
              {business.name} · {stateLabel(business.stateCode)}
            </span>
          )}

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" size="sm" icon={<Plus className="h-4 w-4" aria-hidden />} className="hidden md:inline-flex">
                Create
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              {CREATE_ITEMS.map((c) => (
                <DropdownMenuLinkItem key={c.href} href={c.href}>
                  {c.label}
                </DropdownMenuLinkItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>

          <button
            type="button"
            onClick={() => window.dispatchEvent(new Event('open-command-palette'))}
            className="flex h-9 items-center gap-2 rounded-md border border-line px-2.5 text-sm text-muted hover:bg-canvas"
            aria-label="Search everything"
          >
            <Search className="h-4 w-4" aria-hidden />
            <span className="hidden sm:inline">Search</span>
            <kbd className="hidden rounded border border-line bg-canvas px-1.5 text-xs md:inline">⌘K / Ctrl K</kbd>
          </button>

          <SyncIndicator />

          <ThemeToggle />

          <SignOutButton />
        </div>
      </header>

      <div className="flex flex-1">
        {/* Sidebar (md+) — hidden on form pages */}
        {!isFormPage && <Sidebar groups={NAV_GROUPS_FOR_ROLE} isActive={isActive} />}

        {/* Main content */}
        <main className="flex-1 overflow-auto">
          <div className={cn('mx-auto p-4 md:p-6', isFormPage ? 'max-w-5xl' : 'max-w-7xl')}>{children}</div>
        </main>
      </div>

      {/* Mobile bottom nav — hidden on form pages */}
      {!isFormPage && (
        <nav aria-label="Main" className="no-print sticky bottom-0 z-30 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:hidden">
          <ul className="flex justify-around">
            {BOTTOM_NAV_ITEMS.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={isActive(item.href) ? 'page' : undefined}
                  onClick={() => { setMoreOpen(false); setCreateOpen(false) }}
                  className={cn(
                    'flex min-h-[44px] flex-col items-center justify-center gap-0.5 px-2 py-1 text-xs transition-colors',
                    isActive(item.href)
                      ? 'font-medium text-brand-dark'
                      : 'text-muted',
                  )}
                >
                  <item.icon className="h-5 w-5" aria-hidden />
                  {item.href === '/parties' ? 'Parties' : item.label.replace(' (POS)', '')}
                </Link>
              </li>
            ))}
            <li>
              <button
                type="button"
                aria-label="Create new"
                aria-expanded={createOpen}
                onClick={() => { setCreateOpen((o) => !o); setMoreOpen(false) }}
                className="flex min-h-[44px] flex-col items-center justify-center gap-0.5 px-2 py-1 text-xs"
              >
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-brand text-brand-fg">
                  <Plus className="h-5 w-5" aria-hidden />
                </span>
                New
              </button>
            </li>
            <li>
              <button
                type="button"
                aria-expanded={moreOpen}
                onClick={() => { setMoreOpen((o) => !o); setCreateOpen(false) }}
                className={cn(
                  'flex min-h-[44px] flex-col items-center justify-center gap-0.5 px-2 py-1 text-xs transition-colors',
                  moreOpen ? 'font-medium text-brand-dark' : 'text-muted',
                )}
              >
                <MoreHorizontal className="h-5 w-5" aria-hidden />
                More
              </button>
            </li>
          </ul>
        </nav>
      )}

      {/* More sheet (phones) */}
      {!isFormPage && (
        <Sheet side="bottom" open={moreOpen} onOpenChange={setMoreOpen} title="More" className="md:hidden">
          <ul className="grid grid-cols-3 gap-1">
            {MORE_ITEMS.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={isActive(item.href) ? 'page' : undefined}
                  onClick={() => setMoreOpen(false)}
                  className={cn(
                    'flex min-h-[56px] flex-col items-center justify-center gap-1 rounded-lg px-2 py-2 text-center text-xs transition-colors',
                    isActive(item.href)
                      ? 'bg-brand-tint font-medium text-brand-dark'
                      : 'text-muted hover:bg-canvas',
                  )}
                >
                  <item.icon className="h-5 w-5" />
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </Sheet>
      )}
      {/* Quick-create sheet (phones) */}
      {!isFormPage && (
        <Sheet side="bottom" open={createOpen} onOpenChange={setCreateOpen} title="Create" className="md:hidden">
          <ul className="grid gap-1">
            {CREATE_ITEMS.map((c) => (
              <li key={c.href}>
                <Link href={c.href} onClick={() => setCreateOpen(false)} className="flex min-h-[44px] items-center rounded-lg px-3 text-sm hover:bg-canvas">
                  {c.label}
                </Link>
              </li>
            ))}
          </ul>
        </Sheet>
      )}
      <CommandPalette role={role} />
      <ShortcutsSheet />
    </div>
  )
}
