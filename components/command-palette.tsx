'use client'

import { useEffect, useRef, useState, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { Search, FileText, ShoppingCart, Receipt, Users, Package } from 'lucide-react'

interface NavItem {
  label: string
  href: string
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

const ACTIONS: FlatItem[] = [
  {
    label: 'New invoice',
    sub: 'Ctrl+N',
    href: '/invoices/new',
    icon: <FileText className="h-4 w-4 shrink-0" />,
  },
  {
    label: 'New purchase',
    sub: '⌘⇧P',
    href: '/purchases/new',
    icon: <ShoppingCart className="h-4 w-4 shrink-0" />,
  },
  {
    label: 'New expense',
    sub: '⌘⇧E',
    href: '/expenses/new',
    icon: <Receipt className="h-4 w-4 shrink-0" />,
  },
]

function useDebounce<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(t)
  }, [value, delay])
  return debounced
}

export function CommandPalette({ navItems }: { navItems: NavItem[] }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIdx, setActiveIdx] = useState(0)
  const [invoices, setInvoices] = useState<InvoiceResult[]>([])
  const [parties, setParties] = useState<PartyResult[]>([])
  const [items, setItems] = useState<ItemResult[]>([])
  const inputRef = useRef<HTMLInputElement>(null)
  const debouncedQuery = useDebounce(query, 150)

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
  }, [open, router])

  // Focus input when opened
  useEffect(() => {
    if (open) {
      setQuery('')
      setActiveIdx(0)
      setTimeout(() => inputRef.current?.focus(), 0)
    }
  }, [open])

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
        ...parties.map((p) => ({
          label: p.name,
          href: `/parties/${p.id}`,
          icon: <Users className="h-4 w-4 shrink-0" />,
        })),
        ...items.map((it) => ({
          label: it.name,
          href: `/items/${it.id}`,
          icon: <Package className="h-4 w-4 shrink-0" />,
        })),
        ...navItems
          .filter((n) => n.label.toLowerCase().includes(query.toLowerCase()))
          .map((n) => ({
            label: n.label,
            href: n.href,
            icon: <Search className="h-4 w-4 shrink-0" />,
          })),
      ]
    : [
        ...ACTIONS,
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

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 pt-16"
      onClick={() => setOpen(false)}
    >
      <div
        className="max-w-lg w-full mx-4 bg-surface border border-line rounded-xl shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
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
            className="flex-1 border-none bg-transparent px-3 py-3 text-sm outline-none"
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
              <Section label="Actions">
                {ACTIONS.map((item, i) => (
                  <Row
                    key={item.href}
                    item={item}
                    active={activeIdx === i}
                    onClick={() => navigate(item.href)}
                  />
                ))}
              </Section>
              <Section label="Pages">
                {navItems.map((n, i) => (
                  <Row
                    key={n.href}
                    item={{ label: n.label, href: n.href, icon: <Search className="h-4 w-4 shrink-0" /> }}
                    active={activeIdx === ACTIONS.length + i}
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
                    <Row
                      key={p.id}
                      item={{
                        label: p.name,
                        href: `/parties/${p.id}`,
                        icon: <Users className="h-4 w-4 shrink-0" />,
                      }}
                      active={activeIdx === invoices.length + i}
                      onClick={() => navigate(`/parties/${p.id}`)}
                    />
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
                      active={activeIdx === invoices.length + parties.length + i}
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
    </div>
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
