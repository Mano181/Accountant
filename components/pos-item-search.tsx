'use client'

import { useRef, useState, useEffect, useCallback } from 'react'
import { Search, ScanBarcode } from 'lucide-react'
import { BarcodeScanner } from './barcode-scanner'
import { Button, inputStyles } from './ui'
import { cn } from '@/lib/utils'
import { stockText } from '@/lib/units'

export interface POSItem {
  id: string
  name: string
  hsnCode: string | null
  barcode: string | null
  unit: string
  packUnit?: string
  packSize?: string
  packPrice?: string
  salePrice: string
  gstRatePct: string
  stockQty: string
}

interface Props {
  onItemPick: (item: POSItem) => void
}

export function PosItemSearch({ onItemPick }: Props) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<POSItem[]>([])
  const [open, setOpen] = useState(false)
  /** Why the list is empty: nothing found, or the search could not run. */
  const [note, setNote] = useState('')
  const [activeIdx, setActiveIdx] = useState(0)
  const [scanning, setScanning] = useState(false)
  const [scanSupported, setScanSupported] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    // Show scan button if camera is accessible — ZXing handles browsers without native BarcodeDetector
    const supported = typeof window !== 'undefined' &&
      !!navigator.mediaDevices?.getUserMedia
    setScanSupported(supported)
  }, [])

  const search = useCallback((q: string) => {
    if (q.trim().length < 1) {
      setResults([])
      setNote('')
      setOpen(false)
      return
    }
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(async () => {
      const res = await fetch(`/api/items/search?q=${encodeURIComponent(q)}&limit=20`).catch(() => null)
      const data: POSItem[] = res?.ok ? await res.json() : []
      setResults(data)
      setActiveIdx(0)
      setOpen(data.length > 0)
      setNote(data.length > 0 ? '' : res?.ok ? `No item matches “${q.trim()}”.` : 'Search is not working. Check the connection and try again.')
    }, 150)
  }, [])

  useEffect(() => {
    search(query)
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current) }
  }, [query, search])

  // Auto-focus on mount
  useEffect(() => { inputRef.current?.focus() }, [])

  function pick(item: POSItem) {
    onItemPick(item)
    setQuery('')
    setResults([])
    setOpen(false)
    inputRef.current?.focus()
  }

  async function handleBarcodeScan(barcode: string) {
    setScanning(false)
    // Try exact barcode match first via search
    const res = await fetch(`/api/items/search?q=${encodeURIComponent(barcode)}&limit=5`)
    if (res.ok) {
      const data: POSItem[] = await res.json()
      const exact = data.find((item) => item.barcode === barcode)
      if (exact) {
        pick(exact)
        return
      }
      if (data.length === 1) {
        pick(data[0])
        return
      }
    }
    // No exact match — populate search field
    setQuery(barcode)
    inputRef.current?.focus()
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (!open) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIdx((i) => Math.min(i + 1, results.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIdx((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (results[activeIdx]) pick(results[activeIdx])
    } else if (e.key === 'Escape') {
      setOpen(false)
    }
  }

  return (
    <>
      {scanning && (
        <BarcodeScanner
          onScan={handleBarcodeScan}
          onClose={() => setScanning(false)}
        />
      )}
    <div className="relative">
      <div className="relative flex gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted pointer-events-none" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            onFocus={() => results.length > 0 && setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 150)}
            placeholder="Search items by name or barcode…"
            aria-label="Search items by name or barcode"
            className={cn(inputStyles, 'h-12 pl-10 pr-4 sm:h-12 sm:text-sm')}
            autoComplete="off"
          />
        </div>
        {scanSupported && (
          <Button
            type="button"
            variant="secondary"
            onClick={() => setScanning(true)}
            title="Scan barcode"
            aria-label="Scan barcode"
            className="h-12 w-12 shrink-0 px-0 sm:h-12"
          >
            <ScanBarcode className="h-5 w-5" />
          </Button>
        )}
      </div>

      {note && <p role="status" className="mt-2 text-sm text-muted">{note}</p>}

      {open && results.length > 0 && (
        <ul className="absolute z-50 mt-1 max-h-72 w-full overflow-auto rounded-lg border border-line bg-surface shadow-lg">
          {results.map((item, idx) => (
            <li
              key={item.id}
              onMouseDown={() => pick(item)}
              className={`flex cursor-pointer items-center justify-between px-4 py-3 text-sm ${
                idx === activeIdx ? 'bg-brand-tint' : 'hover:bg-canvas'
              }`}
            >
              <div>
                <span className="font-medium">{item.name}</span>
                {item.hsnCode && (
                  <span className="ml-2 text-xs text-muted">HSN {item.hsnCode}</span>
                )}
              </div>
              <div className="flex items-center gap-3 text-right">
                <span className="text-xs text-muted">{stockText(item.stockQty, item)}</span>
                <span className="font-semibold">₹{Number(item.salePrice).toLocaleString('en-IN')}</span>
                <span className="text-xs text-muted">{Number(item.gstRatePct)}%</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
    </>
  )
}
