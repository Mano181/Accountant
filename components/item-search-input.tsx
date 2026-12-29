'use client'

import { useState, useRef, useEffect } from 'react'
import { quickCreateItemAction } from '@/app/(app)/items/actions'
import { GST_RATES, UNITS } from '@/lib/states'
import { Button, Dialog, Field, Input, Select, inputStyles } from './ui'
import { useIsOwner } from './role-context'

export interface CatalogItem {
  id: string
  name: string
  hsnCode: string
  unit: string
  price: string
  gstRatePct: string
  stockQty: string
  barcode?: string
  /** The bigger unit it is also sold in, how many loose units it holds, and its own price. */
  packUnit?: string
  packSize?: string
  packPrice?: string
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
  /** Which price a newly created item brings to the line: the sale price (default) or the cost. */
  newItemPrice?: 'sale' | 'purchase'
  /** Called with a newly created item so the form can add it to its catalogue for later rows. */
  onItemCreated?: (item: CatalogItem) => void
}

export function ItemSearchInput({
  items,
  description,
  itemId,
  onDescriptionChange,
  onItemPick,
  onItemClear,
  placeholder,
  newItemPrice = 'sale',
  onItemCreated,
}: Props) {
  const isOwner = useIsOwner()
  const [open, setOpen] = useState(false)
  const [activeIdx, setActiveIdx] = useState(-1)
  const ref = useRef<HTMLDivElement>(null)
  const [creating, setCreating] = useState(false)
  const [draft, setDraft] = useState({ name: '', salePrice: '', gstRatePct: '18', hsnCode: '', unit: 'PCS', openingStock: '', purchasePrice: '' })
  const [createError, setCreateError] = useState('')
  const [saving, setSaving] = useState(false)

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
  const typed = description.trim()
  const offline = typeof navigator !== 'undefined' && !navigator.onLine
  // "+ Create item" is an explicit last row: it is only ever used when chosen, never on Tab or a bare Enter
  const showCreate = typed.length > 0 && !itemId
  const createIdx = visibleItems.length
  const rowCount = visibleItems.length + (showCreate ? 1 : 0)

  function openCreate() {
    if (offline) return
    setDraft({ name: typed, salePrice: '', gstRatePct: '18', hsnCode: '', unit: 'PCS', openingStock: '', purchasePrice: '' })
    setCreateError('')
    setCreating(true)
    setOpen(false)
    setActiveIdx(-1)
  }

  async function saveNewItem() {
    setSaving(true)
    setCreateError('')
    const res = await quickCreateItemAction(draft)
    setSaving(false)
    if (!res.ok) { setCreateError(res.error); return }
    const it = res.item
    const catalog: CatalogItem = {
      id: it.id,
      name: it.name,
      hsnCode: it.hsnCode,
      unit: it.unit,
      price: newItemPrice === 'purchase' ? it.purchasePrice : it.salePrice,
      wholesalePrice: '',
      gstRatePct: it.gstRatePct,
      stockQty: it.stockQty,
      barcode: '',
    }
    onItemCreated?.(catalog)
    onItemPick(catalog)
    setCreating(false)
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (!open || rowCount === 0) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIdx((i) => Math.min(i + 1, rowCount - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIdx((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Enter') {
      if (showCreate && activeIdx === createIdx) {
        e.preventDefault()
        openCreate()
      } else if (activeIdx >= 0 && visibleItems[activeIdx]) {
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
          data-line-field="desc"
          aria-label="Item or description"
          value={description}
          onChange={handleChange}
          onFocus={() => description.length > 0 && setOpen(true)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder ?? 'Search items or type description…'}
          autoComplete="off"
          className={inputStyles}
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
      {open && rowCount > 0 && (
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
          {showCreate && (
            <button
              type="button"
              aria-disabled={offline}
              className={`w-full border-t border-line px-3 py-2 text-left text-sm font-medium ${offline ? 'cursor-not-allowed text-muted' : 'text-brand'} ${activeIdx === createIdx ? 'bg-brand/10' : 'hover:bg-canvas'}`}
              onMouseDown={(e) => {
                e.preventDefault()
                openCreate()
              }}
            >
              + Create item “{typed}”{offline ? ' (needs internet)' : ''}
            </button>
          )}
        </div>
      )}
      <Dialog
        open={creating}
        onOpenChange={(o) => { setCreating(o); if (!o) setCreateError('') }}
        title="Create item"
        footer={
          <>
            <Button type="button" variant="ghost" size="sm" onClick={() => setCreating(false)}>Cancel</Button>
            <Button type="button" size="sm" onClick={saveNewItem} disabled={saving || !draft.name.trim()}>{saving ? 'Saving…' : 'Save and use'}</Button>
          </>
        }
      >
        <div
          className="mt-3 grid gap-3"
          // The dialog sits inside the line editor in the React tree: keep its keys from reaching the row handlers
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Enter' && !saving && draft.name.trim()) { e.preventDefault(); void saveNewItem() }
          }}
        >
          <Field label="Item name" htmlFor="qi-name">
            <Input id="qi-name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} autoFocus />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Sale price" htmlFor="qi-price">
              <Input id="qi-price" type="number" step="0.01" min="0" value={draft.salePrice} onChange={(e) => setDraft({ ...draft, salePrice: e.target.value })} />
            </Field>
            <Field label="GST %" htmlFor="qi-gst">
              <Select id="qi-gst" value={draft.gstRatePct} onChange={(e) => setDraft({ ...draft, gstRatePct: e.target.value })}>
                {GST_RATES.map((r) => <option key={r} value={String(r)}>{r}%</option>)}
              </Select>
            </Field>
            <Field label="HSN / SAC" htmlFor="qi-hsn">
              <Input id="qi-hsn" maxLength={8} inputMode="numeric" value={draft.hsnCode} onChange={(e) => setDraft({ ...draft, hsnCode: e.target.value })} />
            </Field>
            <Field label="Unit" htmlFor="qi-unit">
              <Select id="qi-unit" value={draft.unit} onChange={(e) => setDraft({ ...draft, unit: e.target.value })}>
                {UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
              </Select>
            </Field>
            <Field label="Opening stock" htmlFor="qi-stock" hint="Optional.">
              <Input id="qi-stock" type="number" step="0.001" min="0" value={draft.openingStock} onChange={(e) => setDraft({ ...draft, openingStock: e.target.value })} />
            </Field>
            {isOwner && (
              <Field label="Cost per unit" htmlFor="qi-cost" hint="Values the opening stock.">
                <Input id="qi-cost" type="number" step="0.01" min="0" value={draft.purchasePrice} onChange={(e) => setDraft({ ...draft, purchasePrice: e.target.value })} />
              </Field>
            )}
          </div>
          {createError && <p className="text-xs text-danger" role="alert">{createError}</p>}
        </div>
      </Dialog>
    </div>
  )
}
