'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import {
  LayoutDashboard,
  FileText,
  ShoppingCart,
  ArrowDownToLine,
  ArrowUpFromLine,
  Users,
  Package,
  Receipt,
  Settings,
  ClipboardList,
  FileMinus,
  FilePlus,
  Landmark,
  CreditCard,
  Banknote,
  BarChart2,
  FileSpreadsheet,
  MonitorSmartphone,
  MoreHorizontal,
  History,
  UserCog,
  X,
} from 'lucide-react'
import { useState } from 'react'
import { cn } from '@/lib/utils'
import { switchBusinessAction } from '@/app/(app)/actions'
import { SignOutButton } from './sign-out-button'
import { stateLabel } from '@/lib/states'
import type { ActiveBusiness } from '@/lib/tenant'
import { CommandPalette } from './command-palette'
import { ThemeToggle } from './theme-toggle'
import { SyncIndicator } from './sync-indicator'

type NavItem = {
  label: string
  href: string
  icon: React.ComponentType<{ className?: string }>
  /** Hidden from staff accounts. */
  ownerOnly?: boolean
}

const NAV_GROUPS: { label?: string; items: NavItem[] }[] = [
  {
    items: [
      { label: 'Dashboard', href: '/dashboard', icon: LayoutDashboard },
      { label: 'POS', href: '/pos', icon: MonitorSmartphone },
    ],
  },
  {
    label: 'Sales',
    items: [
      { label: 'Invoices', href: '/invoices', icon: FileText },
      { label: 'Estimates', href: '/estimates', icon: ClipboardList },
      { label: 'Credit Notes', href: '/credit-notes', icon: FileMinus },
      { label: 'Receivables', href: '/receivables', icon: ArrowDownToLine },
      { label: 'Payments In', href: '/payments', icon: CreditCard },
    ],
  },
  {
    label: 'Purchases',
    items: [
      { label: 'Purchases', href: '/purchases', icon: ShoppingCart },
      { label: 'Debit Notes', href: '/debit-notes', icon: FilePlus },
      { label: 'Payables', href: '/payables', icon: ArrowUpFromLine },
      { label: 'Payments Out', href: '/payment-outs', icon: Banknote },
    ],
  },
  {
    label: 'Manage',
    items: [
      { label: 'Parties', href: '/parties', icon: Users },
      { label: 'Items', href: '/items', icon: Package },
      { label: 'Expenses', href: '/expenses', icon: Receipt, ownerOnly: true },
      { label: 'Loans', href: '/loans', icon: Landmark, ownerOnly: true },
    ],
  },
  {
    label: 'Reports',
    items: [
      { label: 'P&L / BS', href: '/reports/pl', icon: BarChart2, ownerOnly: true },
      { label: 'GSTR-3B', href: '/reports/gstr3b', icon: FileSpreadsheet, ownerOnly: true },
    ],
  },
  {
    items: [
      { label: 'Settings', href: '/settings/business', icon: Settings, ownerOnly: true },
      { label: 'Team', href: '/settings/team', icon: UserCog, ownerOnly: true },
      { label: 'Activity', href: '/activity', icon: History, ownerOnly: true },
    ],
  },
]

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
  const BOTTOM_NAV_ITEMS = NAV_ITEMS.slice(0, 5)
  const MORE_ITEMS = NAV_ITEMS.slice(5)
  const [moreOpen, setMoreOpen] = useState(false)
  const isFormPage = pathname.endsWith('/new') || pathname.endsWith('/edit')

  function isActive(href: string) {
    if (href === '/dashboard') return pathname === '/dashboard'
    return pathname === href || pathname.startsWith(href + '/')
  }

  return (
    <div className="flex min-h-full flex-col">
      {/* Header */}
      <header className="no-print sticky top-0 z-40 flex h-14 items-center justify-between border-b border-line bg-surface px-4">
        <Link href="/dashboard" className="text-sm font-semibold tracking-tight">
          Accountant
        </Link>

        <div className="flex items-center gap-3">
          {businesses.length > 1 ? (
            <form action={switchBusinessAction}>
              <select
                name="businessId"
                defaultValue={business.id}
                className="h-11 rounded-md border border-line bg-surface px-2 text-sm focus-visible:outline-2 focus-visible:outline-brand sm:h-8"
                onChange={(e) => {
                  e.currentTarget.form?.requestSubmit()
                }}
              >
                {businesses.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </form>
          ) : (
            <span className="max-w-[140px] truncate text-sm text-muted sm:max-w-none">
              {business.name} · {stateLabel(business.stateCode)}
            </span>
          )}

          <SyncIndicator />

          <ThemeToggle />

          <SignOutButton />
        </div>
      </header>

      <div className="flex flex-1">
        {/* Sidebar (md+) — hidden on form pages */}
        {!isFormPage && (
          <nav className="no-print hidden w-48 shrink-0 overflow-y-auto border-r border-line bg-surface md:block">
            <div className="p-2 space-y-4">
              {NAV_GROUPS_FOR_ROLE.map((group, gi) => (
                <div key={gi}>
                  {group.label && (
                    <p className="mb-1 px-3 text-[11px] font-medium tracking-wide text-muted">
                      {group.label}
                    </p>
                  )}
                  <ul className="space-y-0.5">
                    {group.items.map((item) => (
                      <li key={item.href}>
                        <Link
                          href={item.href}
                          className={cn(
                            'flex items-center gap-2 rounded-md px-3 py-1.5 text-sm transition-colors',
                            isActive(item.href)
                              ? 'bg-brand-tint font-medium text-brand-dark'
                              : 'text-muted hover:bg-canvas hover:text-ink',
                          )}
                        >
                          <item.icon className="h-4 w-4 shrink-0" />
                          {item.label}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </nav>
        )}

        {/* Main content */}
        <main className="flex-1 overflow-auto">
          <div className={cn('mx-auto p-4 md:p-6', isFormPage ? 'max-w-5xl' : 'max-w-7xl')}>{children}</div>
        </main>
      </div>

      {/* Mobile bottom nav — hidden on form pages */}
      {!isFormPage && (
        <nav className="no-print sticky bottom-0 border-t border-line bg-surface md:hidden">
          <ul className="flex justify-around">
            {BOTTOM_NAV_ITEMS.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  onClick={() => setMoreOpen(false)}
                  className={cn(
                    'flex min-h-[44px] flex-col items-center justify-center gap-0.5 px-2 py-1 text-xs transition-colors',
                    isActive(item.href)
                      ? 'font-medium text-brand-dark'
                      : 'text-muted',
                  )}
                >
                  <item.icon className="h-5 w-5" />
                  {item.label}
                </Link>
              </li>
            ))}
            <li>
              <button
                onClick={() => setMoreOpen((o) => !o)}
                className={cn(
                  'flex min-h-[44px] flex-col items-center justify-center gap-0.5 px-2 py-1 text-xs transition-colors',
                  moreOpen ? 'font-medium text-brand-dark' : 'text-muted',
                )}
              >
                <MoreHorizontal className="h-5 w-5" />
                More
              </button>
            </li>
          </ul>
        </nav>
      )}

      {/* More drawer overlay */}
      {!isFormPage && moreOpen && (
        <>
          <div
            className="fixed inset-0 z-40 bg-black/40 md:hidden"
            onClick={() => setMoreOpen(false)}
          />
          <div className="fixed bottom-[57px] left-0 right-0 z-50 rounded-t-xl border-t border-line bg-surface p-4 md:hidden">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-sm font-medium text-ink">More</span>
              <button onClick={() => setMoreOpen(false)} className="text-muted">
                <X className="h-5 w-5" />
              </button>
            </div>
            <ul className="grid grid-cols-3 gap-1">
              {MORE_ITEMS.map((item) => (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={() => setMoreOpen(false)}
                    className={cn(
                      'flex min-h-[56px] flex-col items-center justify-center gap-1 rounded-lg px-2 py-2 text-xs transition-colors',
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
          </div>
        </>
      )}
      <CommandPalette navItems={NAV_ITEMS.map((n) => ({ label: n.label, href: n.href }))} />
    </div>
  )
}
