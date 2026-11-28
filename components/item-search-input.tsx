'use client'

import { useState, useRef, useEffect } from 'react'

export interface CatalogItem {
  id: string
  name: string
  hsnCode: string
  unit: string
  price: string
  gstRatePct: string
  stockQty: string
  barcode?: string
  /** Price for customers on the wholesale level, when the item has one. */
  wholesalePrice?: string
}

interface Props {
  items: CatalogItem[]
  description: string
  itemId: string
  onDescriptionChange: (desc: string) => void
  onItemPick: (item: CatalogItem) => void
  onItemClear: () => void
  placeholder?: string
}

export function ItemSearchInput({
  items,
  description,
  itemId,
  onDescriptionChange,
  onItemPick,
  onItemClear,
  placeholder,
}: Props) {
  const [open, setOpen] = useState(false)
  const [activeIdx, setActiveIdx] = useState(-1)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function handleDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handleDown)
    return () => document.removeEventListener('mousedown', handleDown)
  }, [])

  const words = description.toLowerCase().split(/\s+/).filter(Boolean)
  const filtered =
    words.length === 0
      ? items
      : items.filter((item) => {
          const hay = `${item.name} ${item.hsnCode}`.toLowerCase()
          return words.every((w) => hay.includes(w))
        })

  function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    const v = e.target.value
    onDescriptionChange(v)
    setOpen(v.length > 0)
    setActiveIdx(-1)
    if (v === '') onItemClear()
  }

  const visibleItems = filtered.slice(0, 20)

  function handleKeyDown(e: React.KeyboardEvent) {
    if (!open || visibleItems.length === 0) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIdx((i) => Math.min(i + 1, visibleItems.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIdx((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Enter') {
      if (activeIdx >= 0 && visibleItems[activeIdx]) {
        e.preventDefault()
        onItemPick(visibleItems[activeIdx])
        setOpen(false)
        setActiveIdx(-1)
      }
    } else if (e.key === 'Escape') {
      setOpen(false)
      setActiveIdx(-1)
    }
  }

  return (
    <div ref={ref} className="relative">
      <div className="relative">
        <input
          type="text"
          value={description}
          onChange={handleChange}
          onFocus={() => description.length > 0 && setOpen(true)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder ?? 'Search items or type description…'}
          autoComplete="off"
          className="w-full rounded-md border border-line bg-surface px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-brand focus:border-brand placeholder:text-muted"
        />
        {itemId && (
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault()
              onItemClear()
            }}
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded px-1 text-xs text-muted hover:text-ink"
            title="Unlink catalog item"
          >
            unlink
          </button>
        )}
      </div>
      {open && visibleItems.length > 0 && (
        <div className="absolute z-50 left-0 right-0 top-full mt-1 max-h-60 overflow-y-auto rounded-md border border-line bg-surface shadow-lg">
          {visibleItems.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              className={`w-full text-left px-3 py-2 ${idx === activeIdx ? 'bg-brand/10' : 'hover:bg-canvas'}`}
              onMouseDown={(e) => {
                e.preventDefault()
                onItemPick(item)
                setOpen(false)
                setActiveIdx(-1)
              }}
            >
              <div className="flex justify-between gap-2">
                <span className="text-sm font-medium">{item.name}</span>
                <span className="text-xs text-muted whitespace-nowrap">
                  ₹{item.price} · {item.gstRatePct}%
                </span>
              </div>
              {item.hsnCode && (
                <div className="text-xs text-muted">
                  HSN {item.hsnCode} · {Number(item.stockQty)} in stock
                </div>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
