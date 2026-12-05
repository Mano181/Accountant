'use client'

import { useState } from 'react'
import { Banknote, Smartphone, X, ChevronLeft } from 'lucide-react'
import { formatINR } from '@/lib/gst'
import { Button, Input } from './ui'
import type { Tender, InvoiceTotals } from './pos-terminal'

interface Props {
  totals: InvoiceTotals
  tenders: Tender[]
  isProcessing: boolean
  error: string | null
  onAddTender: (tender: Tender) => void
  onRemoveTender: (index: number) => void
  onComplete: () => void
  onBack: () => void
}

export function PosPaymentPanel({
  totals,
  tenders,
  isProcessing,
  error,
  onAddTender,
  onRemoveTender,
  onComplete,
  onBack,
}: Props) {
  const [mode, setMode] = useState<'CASH' | 'UPI' | null>(null)
  const [cashAmount, setCashAmount] = useState('')
  const [upiRef, setUpiRef] = useState('')
  const [upiConfirmed, setUpiConfirmed] = useState(false)

  const tenderTotal = tenders.reduce((s, t) => s + t.amount, 0)
  const remaining = Math.max(0, totals.total.toNumber() - tenderTotal)
  const change = mode === 'CASH' && parseFloat(cashAmount) > remaining
    ? parseFloat(cashAmount) - remaining
    : 0

  const canComplete =
    tenders.length > 0 &&
    tenderTotal >= totals.total.toNumber() &&
    !isProcessing

  function addCash() {
    const amt = parseFloat(cashAmount)
    if (!amt || amt <= 0) return
    onAddTender({ mode: 'CASH', amount: amt })
    setCashAmount('')
    setMode(null)
  }

  function addUPI() {
    if (!upiConfirmed) return
    onAddTender({ mode: 'UPI', amount: remaining, reference: upiRef || undefined })
    setUpiRef('')
    setUpiConfirmed(false)
    setMode(null)
  }

  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className="border-b border-line px-4 py-3">
        <Button variant="ghost" size="sm" onClick={onBack} icon={<ChevronLeft className="h-4 w-4" />}>
          Back to cart
        </Button>
      </div>

      <div className="flex-1 overflow-auto px-4 py-4 space-y-4">
        {/* Total due */}
        <div className="rounded-lg bg-canvas px-4 py-3">
          <div className="text-sm text-muted">Total due</div>
          <div className="text-3xl font-bold">{formatINR(totals.total)}</div>
        </div>

        {/* Existing tenders */}
        {tenders.length > 0 && (
          <div className="space-y-2">
            {tenders.map((t, i) => (
              <div key={i} className="flex items-center justify-between rounded-lg border border-line px-3 py-2 text-sm">
                <div className="flex items-center gap-2">
                  {t.mode === 'CASH' ? <Banknote className="h-4 w-4 text-positive" /> : <Smartphone className="h-4 w-4 text-brand" />}
                  <span className="font-medium">{t.mode}</span>
                  {t.reference && <span className="text-muted text-xs">#{t.reference}</span>}
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold">{formatINR(t.amount)}</span>
                  <Button variant="ghost" size="icon" onClick={() => onRemoveTender(i)} aria-label="Remove this payment" className="hover:text-danger">
                    <X className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            ))}
            {remaining > 0 && (
              <div className="text-sm text-muted">Remaining: <span className="font-semibold text-ink">{formatINR(remaining)}</span></div>
            )}
          </div>
        )}

        {/* Mode selector */}
        {remaining > 0 && mode === null && (
          <div className="grid grid-cols-2 gap-3">
            <button
              onClick={() => { setMode('CASH'); setCashAmount(String(remaining.toFixed(2))) }}
              className="flex flex-col items-center gap-2 rounded-xl border-2 border-line p-4 hover:border-brand hover:bg-brand-tint transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
            >
              <Banknote className="h-8 w-8 text-positive" />
              <span className="font-semibold">Cash</span>
            </button>
            <button
              onClick={() => setMode('UPI')}
              className="flex flex-col items-center gap-2 rounded-xl border-2 border-line p-4 hover:border-brand hover:bg-brand-tint transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
            >
              <Smartphone className="h-8 w-8 text-brand" />
              <span className="font-semibold">UPI</span>
            </button>
          </div>
        )}

        {/* Cash input */}
        {mode === 'CASH' && (
          <div className="space-y-3 rounded-xl border-2 border-positive/40 bg-positive-tint p-4">
            <div className="font-semibold flex items-center gap-2">
              <Banknote className="h-4 w-4 text-positive" /> Cash
            </div>
            <div>
              <label htmlFor="pos-cash-amount" className="text-xs text-muted">Amount tendered</label>
              <div className="relative mt-1">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted">₹</span>
                <Input
                  id="pos-cash-amount"
                  type="number"
                  value={cashAmount}
                  onChange={(e) => setCashAmount(e.target.value)}
                  min={0}
                  step={1}
                  autoFocus
                  onKeyDown={(e) => e.key === 'Enter' && addCash()}
                  className="h-10 pl-7 pr-3 text-right font-semibold"
                />
              </div>
            </div>
            {change > 0 && (
              <div className="text-sm font-semibold text-positive">
                Change: {formatINR(change)}
              </div>
            )}
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setMode(null)} className="flex-1">
                Cancel
              </Button>
              <Button
                onClick={addCash}
                disabled={!cashAmount || parseFloat(cashAmount) < remaining}
                className="flex-1 bg-positive text-positive-fg hover:bg-positive hover:opacity-90"
              >
                Add Cash
              </Button>
            </div>
          </div>
        )}

        {/* UPI input */}
        {mode === 'UPI' && (
          <div className="space-y-3 rounded-xl border-2 border-brand/40 bg-brand-tint p-4">
            <div className="font-semibold flex items-center gap-2">
              <Smartphone className="h-4 w-4 text-brand" /> UPI — {formatINR(remaining)}
            </div>
            <div>
              <label htmlFor="pos-upi-ref" className="text-xs text-muted">Reference / UTR (optional)</label>
              <Input
                id="pos-upi-ref"
                type="text"
                value={upiRef}
                onChange={(e) => setUpiRef(e.target.value)}
                placeholder="e.g. 123456789012"
                className="mt-1"
              />
            </div>
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={upiConfirmed}
                onChange={(e) => setUpiConfirmed(e.target.checked)}
                className="h-4 w-4 rounded border-line accent-brand"
              />
              <span className="text-sm font-medium">Payment confirmed on customer&apos;s device</span>
            </label>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setMode(null)} className="flex-1">
                Cancel
              </Button>
              <Button onClick={addUPI} disabled={!upiConfirmed} className="flex-1">
                Add UPI
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Error */}
      {error && (
        <div className="mx-4 mb-2 rounded-lg bg-danger-tint px-3 py-2 text-sm text-danger">
          {error}
        </div>
      )}

      {/* Complete button */}
      <div className="border-t border-line p-3">
        <Button onClick={onComplete} disabled={!canComplete} size="lg" className="w-full">
          {isProcessing ? 'Processing…' : 'Complete Sale ✓'}
        </Button>
      </div>
    </div>
  )
}
