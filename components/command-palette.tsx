'use client'

import { useEffect, useRef, useState, useCallback, useMemo } from 'react'
import { useRouter, usePathname } from 'next/navigation'
import { Dialog } from './ui'
import {
  Search,
  FileText,
  ShoppingCart,
  Receipt,
  Users,
  Package,
  ArrowDownToLine,
  ArrowUpFromLine,
  Clock,
  ClipboardList,
  PackageCheck,
} from 'lucide-react'
import { NAV_GROUPS, REPORT_GROUPS } from './nav-config'

const RECENT_KEY = 'recent-pages'
const RECENT_MAX = 5

/** "C" then one of these letters jumps to a create form (Zoho-style). */
const CREATE_HOTKEYS: Record<string, { href: string; ownerOnly?: boolean }> = {
  i: { href: '/invoices/new' },
  p: { href: '/purchases/new' },
  r: { href: '/payments/new' },
  m: { href: '/payment-outs/new' },
  e: { href: '/expenses/new', ownerOnly: true },
  n: { href: '/parties/new' },
  t: { href: '/items/new' },
  f: { href: '/estimates/new?kind=proforma' },
  d: { href: '/delivery-challans/new' },
}

function isTypingTarget(el: Element | null) {
  const node = el as HTMLElement | null
  if (!node) return false
  const tag = node.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || node.isContentEditable
}

function readRecent(): { label: string; href: string }[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]')
    return Array.isArray(v)
      ? v.filter((x) => x && typeof x.label === 'string' && typeof x.href === 'string')
      : []
  } catch {
    return []
  }
}

interface InvoiceResult {
  id: string
  number: string
  partyName: string | null
  date: string
  total: string
  status: string
}

interface PartyResult {
  id: string
  name: string
}

interface ItemResult {
  id: string
  name: string
}

interface FlatItem {
  label: string
  sub?: string
  href: string
  icon: React.ReactNode
}

const ico = 'h-4 w-4 shrink-0'
const ACTIONS: (FlatItem & { ownerOnly?: boolean })[] = [
  { label: 'New invoice', sub: 'Ctrl+N · C I', href: '/invoices/new', icon: <FileText className={ico} /> },
  { label: 'New purchase', sub: '⌘⇧P · C P', href: '/purchases/new', icon: <ShoppingCart className={ico} /> },
  { label: 'Money in', sub: 'C R', href: '/payments/new', icon: <ArrowDownToLine className={ico} /> },
  { label: 'Money out', sub: 'C M', href: '/payment-outs/new', icon: <ArrowUpFromLine className={ico} /> },
  { label: 'New expense', sub: '⌘⇧E · C E', href: '/expenses/new', icon: <Receipt className={ico} />, ownerOnly: true },
  { label: 'New party', sub: 'C N', href: '/parties/new', icon: <Users className={ico} /> },
  { label: 'New item', sub: 'C T', href: '/items/new', icon: <Package className={ico} /> },
  { label: 'New proforma invoice', sub: 'C F', href: '/estimates/new?kind=proforma', icon: <ClipboardList className={ico} /> },
  { label: 'New delivery challan', sub: 'C D', href: '/delivery-challans/new', icon: <PackageCheck className={ico} /> },
]

function useDebounce<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(t)
  }, [value, delay])
  return debounced
}

export function CommandPalette({ role }: { role: 'OWNER' | 'STAFF' }) {
  const router = useRouter()
  const pathname = usePathname()
  const isOwner = role === 'OWNER'
  const actions = ACTIONS.filter((a) => !a.ownerOnly || isOwner)
  const navItems = useMemo(() => {
    const seen = new Set<string>()
    const list: { label: string; href: string }[] = []
    const add = (label: string, href: string) => {
      if (seen.has(href)) return
      seen.add(href)
      list.push({ label, href })
    }
    for (const g of NAV_GROUPS)
      for (const i of g.items) if (!i.ownerOnly || isOwner) add(i.label, i.href)
    if (isOwner) for (const g of REPORT_GROUPS) for (const r of g.items) add(r.label, r.href)
    return list
  }, [isOwner])
  const [recent, setRecent] = useState<{ label: string; href: string }[]>([])
  const chordAt = useRef(0)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIdx, setActiveIdx] = useState(0)
  const [invoices, setInvoices] = useState<InvoiceResult[]>([])
  const [parties, setParties] = useState<PartyResult[]>([])
  const [items, setItems] = useState<ItemResult[]>([])
  const inputRef = useRef<HTMLInputElement>(null)
  const debouncedQuery = useDebounce(query, 150)

  // Remember the last few app pages visited (only pages with a known name)
  useEffect(() => {
    const match = navItems.find((n) => n.href === pathname)
    if (!match) return
    const next = [match, ...readRecent().filter((r) => r.href !== match.href)].slice(0, RECENT_MAX)
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(next))
    } catch {
      // storage unavailable: no recent list
    }
  }, [pathname, navItems])

  // Open / close keybinding
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault()
        setOpen(true)
        return
      }
      if ((e.metaKey || e.ctrlKey) && e.key === 'n') {
        e.preventDefault()
        router.push('/invoices/new')
        return
      }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key === 'p') {
        e.preventDefault()
        router.push('/purchases/new')
        return
      }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key === 'e') {
        e.preventDefault()
        router.push('/expenses/new')
        return
      }
      if (e.key === 'Escape') {
        setOpen(false)
        return
      }
      // "C" then a letter opens a create form. Plain keys only, never while typing.
      if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(document.activeElement) || document.querySelector('[role="dialog"]')) {
        chordAt.current = 0
      } else if (e.key === 'c') {
        chordAt.current = Date.now()
        return
      } else if (chordAt.current && Date.now() - chordAt.current < 1000) {
        const target = CREATE_HOTKEYS[e.key.toLowerCase()]
        chordAt.current = 0
        if (target && (!target.ownerOnly || isOwner)) {
          e.preventDefault()
          router.push(target.href)
          return
        }
      }
      // '/' focuses the search bar on the current page
      if (e.key === '/' && !open) {
        const tag = (document.activeElement as HTMLElement)?.tagName
        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
          e.preventDefault()
          const searchInput = document.querySelector<HTMLInputElement>('[data-search-input]')
          searchInput?.focus()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    const onOpen = () => setOpen(true)
    window.addEventListener('open-command-palette', onOpen)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('open-command-palette', onOpen)
    }
  }, [open, router, isOwner])

  // Focus input when opened
  useEffect(() => {
    if (open) {
      setQuery('')
      setActiveIdx(0)
      setRecent(readRecent().filter((r) => r.href !== pathname))
      setTimeout(() => inputRef.current?.focus(), 0)
    }
  }, [open, pathname])

  // Fetch search results
  useEffect(() => {
    if (!open || debouncedQuery.length < 1) {
      setInvoices([])
      setParties([])
      setItems([])
      return
    }
    const q = encodeURIComponent(debouncedQuery)
    Promise.all([
      fetch(`/api/invoices/search?q=${q}&limit=5`).then((r) => r.json()),
      fetch(`/api/parties/search?q=${q}&limit=5`).then((r) => r.json()),
      fetch(`/api/items/search?q=${q}&limit=5`).then((r) => r.json()),
    ]).then(([inv, par, itm]) => {
      setInvoices(inv)
      setParties(par)
      setItems(itm)
      setActiveIdx(0)
    })
  }, [debouncedQuery, open])

  const recentItems: FlatItem[] = recent.map((r) => ({
    label: r.label,
    href: r.href,
    icon: <Clock className="h-4 w-4 shrink-0" />,
  }))

  // Build flattened list of all items for keyboard nav
  const flatItems: FlatItem[] = query
    ? [
        ...invoices.map((inv) => ({
          label: inv.number,
          sub: inv.partyName
            ? `${inv.partyName} · ₹${Number(inv.total).toLocaleString('en-IN')}`
            : `₹${Number(inv.total).toLocaleString('en-IN')}`,
          href: `/invoices/${inv.id}`,
          icon: <FileText className="h-4 w-4 shrink-0" />,
        })),
        // Each customer result is followed by its "Record payment" action
        ...parties.flatMap((p) => [
          {
            label: p.name,
            href: `/parties/${p.id}`,
            icon: <Users className="h-4 w-4 shrink-0" />,
          },
          {
            label: `Record payment for ${p.name}`,
            href: `/payments/new?party=${p.id}`,
            icon: <Users className="h-4 w-4 shrink-0" />,
          },
        ]),
        ...items.map((it) => ({
          label: it.name,
          href: `/items/${it.id}`,
          icon: <Package className="h-4 w-4 shrink-0" />,
        })),
        ...actions.filter((a) => a.label.toLowerCase().includes(query.toLowerCase())),
        ...navItems
          .filter((n) => n.label.toLowerCase().includes(query.toLowerCase()))
          .map((n) => ({
            label: n.label,
            href: n.href,
            icon: <Search className="h-4 w-4 shrink-0" />,
          })),
      ]
    : [
        ...recentItems,
        ...actions,
        ...navItems.map((n) => ({
          label: n.label,
          href: n.href,
          icon: <Search className="h-4 w-4 shrink-0" />,
        })),
      ]

  const navigate = useCallback(
    (href: string) => {
      router.push(href)
      setOpen(false)
    },
    [router],
  )

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIdx((i) => Math.min(i + 1, flatItems.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIdx((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Enter') {
      const item = flatItems[activeIdx]
      if (item) navigate(item.href)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      title="Search"
      titleHidden
      align="top"
      className="max-w-lg overflow-hidden p-0"
    >
      <div>
        {/* Search input row */}
        <div className="flex items-center border-b border-line">
          <Search className="ml-4 h-4 w-4 shrink-0 text-muted" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setActiveIdx(0)
            }}
            onKeyDown={onKeyDown}
            placeholder="Search invoices, parties, items…"
            className="flex-1 border-none bg-transparent px-3 py-3 text-base outline-none sm:text-sm"
          />
          <button
            onClick={() => setOpen(false)}
            className="mr-3 rounded px-1.5 py-0.5 text-xs text-muted border border-line hover:text-ink"
          >
            Esc
          </button>
        </div>

        {/* Results */}
        <div className="max-h-[60vh] overflow-y-auto">
          {!query ? (
            <>
              {recentItems.length > 0 && (
                <Section label="Recent">
                  {recentItems.map((item, i) => (
                    <Row
                      key={item.href}
                      item={item}
                      active={activeIdx === i}
                      onClick={() => navigate(item.href)}
                    />
                  ))}
                </Section>
              )}
              <Section label="Actions">
                {actions.map((item, i) => (
                  <Row
                    key={item.href}
                    item={item}
                    active={activeIdx === recentItems.length + i}
                    onClick={() => navigate(item.href)}
                  />
                ))}
              </Section>
              <Section label="Pages">
                {navItems.map((n, i) => (
                  <Row
                    key={n.href}
                    item={{ label: n.label, href: n.href, icon: <Search className="h-4 w-4 shrink-0" /> }}
                    active={activeIdx === recentItems.length + actions.length + i}
                    onClick={() => navigate(n.href)}
                  />
                ))}
              </Section>
            </>
          ) : (
            <>
              {invoices.length > 0 && (
                <Section label="Invoices">
                  {invoices.map((inv, i) => (
                    <Row
                      key={inv.id}
                      item={{
                        label: inv.number,
                        sub: inv.partyName
                          ? `${inv.partyName} · ₹${Number(inv.total).toLocaleString('en-IN')}`
                          : `₹${Number(inv.total).toLocaleString('en-IN')}`,
                        href: `/invoices/${inv.id}`,
                        icon: <FileText className="h-4 w-4 shrink-0" />,
                      }}
                      active={activeIdx === i}
                      onClick={() => navigate(`/invoices/${inv.id}`)}
                    />
                  ))}
                </Section>
              )}
              {parties.length > 0 && (
                <Section label="Customers / Parties">
                  {parties.map((p, i) => (
                    <div key={p.id}>
                      <Row
                        item={{
                          label: p.name,
                          href: `/parties/${p.id}`,
                          icon: <Users className="h-4 w-4 shrink-0" />,
                        }}
                        active={activeIdx === invoices.length + 2 * i}
                        onClick={() => navigate(`/parties/${p.id}`)}
                      />
                      <Row
                        item={{
                          label: `Record payment for ${p.name}`,
                          href: `/payments/new?party=${p.id}`,
                          icon: <Users className="h-4 w-4 shrink-0" />,
                        }}
                        active={activeIdx === invoices.length + 2 * i + 1}
                        onClick={() => navigate(`/payments/new?party=${p.id}`)}
                      />
                    </div>
                  ))}
                </Section>
              )}
              {items.length > 0 && (
                <Section label="Items">
                  {items.map((it, i) => (
                    <Row
                      key={it.id}
                      item={{
                        label: it.name,
                        href: `/items/${it.id}`,
                        icon: <Package className="h-4 w-4 shrink-0" />,
                      }}
                      active={activeIdx === invoices.length + 2 * parties.length + i}
                      onClick={() => navigate(`/items/${it.id}`)}
                    />
                  ))}
                </Section>
              )}
              {invoices.length === 0 && parties.length === 0 && items.length === 0 && (
                <p className="px-4 py-6 text-center text-sm text-muted">No results</p>
              )}
            </>
          )}
        </div>
      </div>
    </Dialog>
  )
}

function Section({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="px-4 pt-3 pb-1 text-xs font-medium tracking-wide text-muted">
        {label}
      </p>
      {children}
    </div>
  )
}

function Row({
  item,
  active,
  onClick,
}: {
  item: FlatItem
  active: boolean
  onClick: () => void
}) {
  return (
    <div
      className={`flex items-center gap-3 px-4 py-3 cursor-pointer text-sm ${
        active ? 'bg-brand-tint text-brand-dark' : 'text-ink hover:bg-canvas'
      }`}
      onClick={onClick}
    >
      {item.icon}
      <span className="flex-1">{item.label}</span>
      {item.sub && <span className="text-xs text-muted">{item.sub}</span>}
    </div>
  )
}
