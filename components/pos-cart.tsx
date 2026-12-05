'use client'

import { Trash2, Plus, Minus } from 'lucide-react'
import { formatINR } from '@/lib/gst'
import type { CartLine, InvoiceTotals } from './pos-terminal'
import { Th, Td, Button, inputStyles } from './ui'
import { cn } from '@/lib/utils'

interface Props {
  lines: CartLine[]
  totals: InvoiceTotals
  isInterState: boolean
  isGst: boolean
  onQtyChange: (key: number, qty: number) => void
  onRateChange: (key: number, rate: number) => void
  onDiscountChange: (key: number, pct: number) => void
  onRemove: (key: number) => void
  onCheckout: () => void
}

export function PosCart({
  lines,
  totals,
  isInterState,
  isGst,
  onQtyChange,
  onRateChange,
  onDiscountChange,
  onRemove,
  onCheckout,
}: Props) {
  return (
    <div className="flex h-full flex-col">
      {/* Lines */}
      <div className="flex-1 overflow-auto">
        {lines.length === 0 ? (
          <div className="flex h-32 items-center justify-center text-sm text-muted">
            Search and add items to start a sale
          </div>
        ) : (
          <>
            {/* Desktop table */}
            <table className="hidden w-full text-sm md:table">
              <thead>
                <tr>
                  <Th>Item</Th>
                  <Th className="text-center w-28">Qty</Th>
                  <Th numeric className="w-24">Rate</Th>
                  <Th numeric className="w-16">Disc%</Th>
                  <Th numeric className="w-24">Amount</Th>
                  <Th className="w-8" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {lines.map((line) => (
                  <CartRow
                    key={line.key}
                    line={line}
                    onQtyChange={onQtyChange}
                    onRateChange={onRateChange}
                    onDiscountChange={onDiscountChange}
                    onRemove={onRemove}
                  />
                ))}
              </tbody>
            </table>

            {/* Mobile cards */}
            <div className="divide-y divide-line md:hidden">
              {lines.map((line) => (
                <CartCard
                  key={line.key}
                  line={line}
                  onQtyChange={onQtyChange}
                  onRemove={onRemove}
                />
              ))}
            </div>
          </>
        )}
      </div>

      {/* Totals */}
      {lines.length > 0 && (
        <div className="border-t border-line bg-surface px-4 py-3 space-y-1 text-sm">
          <TotalRow label="Subtotal" value={totals.subTotal} />
          {totals.discountAmt.greaterThan(0) && (
            <TotalRow label="Discount" value={totals.discountAmt} negate />
          )}
          {!isGst ? null : isInterState ? (
            <TotalRow label={`IGST`} value={totals.igstAmt} />
          ) : (
            <>
              <TotalRow label="CGST" value={totals.cgstAmt} />
              <TotalRow label="SGST" value={totals.sgstAmt} />
            </>
          )}
          {!totals.roundOff.isZero() && (
            <TotalRow label="Round off" value={totals.roundOff} />
          )}
          <div className="flex justify-between pt-1 border-t border-line font-semibold text-base">
            <span>Total</span>
            <span className="money">{formatINR(totals.total)}</span>
          </div>
        </div>
      )}

      {/* Checkout button */}
      <div className="border-t border-line p-3">
        <Button onClick={onCheckout} disabled={lines.length === 0} size="lg" className="w-full">Proceed to Payment →</Button>
      </div>
    </div>
  )
}

function CartRow({
  line,
  onQtyChange,
  onRateChange,
  onDiscountChange,
  onRemove,
}: {
  line: CartLine
  onQtyChange: (key: number, qty: number) => void
  onRateChange: (key: number, rate: number) => void
  onDiscountChange: (key: number, pct: number) => void
  onRemove: (key: number) => void
}) {
  const lineTotal =
    line.rate * line.qty * (1 - line.discountPct / 100)

  return (
    <tr className={line.qty > line.stockQty && line.stockQty > 0 ? 'bg-warning-tint' : ''}>
      <td className="px-3 py-2">
        <div className="font-medium leading-tight">{line.name}</div>
        {line.qty > line.stockQty && line.stockQty > 0 && (
          <div className="text-xs text-warning">Low stock: {line.stockQty} available</div>
        )}
      </td>
      <td className="px-2 py-2">
        <div className="flex items-center justify-center gap-1">
          <button
            onClick={() => onQtyChange(line.key, Math.max(1, line.qty - 1))}
            aria-label={`Decrease quantity of ${line.name}`}
            className="flex h-7 w-7 items-center justify-center rounded border border-line text-ink hover:bg-canvas focus-visible:outline-2 focus-visible:outline-brand"
          >
            <Minus className="h-3 w-3" />
          </button>
          <input
            type="number"
            value={line.qty}
            min={1}
            step={0.001}
            onChange={(e) => {
              const v = parseFloat(e.target.value)
              if (v > 0) onQtyChange(line.key, v)
            }}
            className={cn(inputStyles, 'h-7 w-14 text-center')}
          />
          <button
            onClick={() => onQtyChange(line.key, line.qty + 1)}
            aria-label={`Increase quantity of ${line.name}`}
            className="flex h-7 w-7 items-center justify-center rounded border border-line text-ink hover:bg-canvas focus-visible:outline-2 focus-visible:outline-brand"
          >
            <Plus className="h-3 w-3" />
          </button>
        </div>
      </td>
      <td className="px-2 py-2">
        <input
          type="number"
          value={line.rate}
          min={0}
          step={0.01}
          onChange={(e) => {
            const v = parseFloat(e.target.value)
            if (v >= 0) onRateChange(line.key, v)
          }}
          className={cn(inputStyles, 'h-7 text-right')}
        />
      </td>
      <td className="px-2 py-2">
        <input
          type="number"
          value={line.discountPct}
          min={0}
          max={100}
          step={0.1}
          onChange={(e) => {
            const v = parseFloat(e.target.value)
            if (v >= 0 && v <= 100) onDiscountChange(line.key, v)
          }}
          className={cn(inputStyles, 'h-7 text-right')}
        />
      </td>
      <Td numeric className="font-medium">
        ₹{lineTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
      </Td>
      <td className="px-1 py-2">
        <button
          onClick={() => onRemove(line.key)}
          aria-label={`Remove ${line.name} from the bill`}
          className="flex h-7 w-7 items-center justify-center rounded text-muted hover:bg-danger-tint hover:text-danger focus-visible:outline-2 focus-visible:outline-brand"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </td>
    </tr>
  )
}

function CartCard({
  line,
  onQtyChange,
  onRemove,
}: {
  line: CartLine
  onQtyChange: (key: number, qty: number) => void
  onRemove: (key: number) => void
}) {
  const lineTotal = line.rate * line.qty * (1 - line.discountPct / 100)

  return (
    <div className={`flex items-center gap-3 px-3 py-3 ${line.qty > line.stockQty && line.stockQty > 0 ? 'bg-warning-tint' : ''}`}>
      <div className="flex-1 min-w-0">
        <div className="font-medium text-sm leading-tight truncate">{line.name}</div>
        <div className="text-xs text-muted mt-0.5 money">
          ₹{line.rate.toLocaleString('en-IN')}
          {line.discountPct > 0 && ` · ${line.discountPct}% off`}
        </div>
        {line.qty > line.stockQty && line.stockQty > 0 && (
          <div className="text-xs text-warning">Low: {line.stockQty} left</div>
        )}
      </div>
      <div className="flex items-center gap-1">
        <button
          onClick={() => onQtyChange(line.key, Math.max(1, line.qty - 1))}
            aria-label={`Decrease quantity of ${line.name}`}
          className="flex h-11 w-11 items-center justify-center rounded border border-line text-ink hover:bg-canvas focus-visible:outline-2 focus-visible:outline-brand"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <span className="w-8 text-center text-sm font-medium">{line.qty}</span>
        <button
          onClick={() => onQtyChange(line.key, line.qty + 1)}
            aria-label={`Increase quantity of ${line.name}`}
          className="flex h-11 w-11 items-center justify-center rounded border border-line text-ink hover:bg-canvas focus-visible:outline-2 focus-visible:outline-brand"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="text-sm font-semibold w-20 text-right money">
        ₹{lineTotal.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
      </div>
      <button
        onClick={() => onRemove(line.key)}
            aria-label={`Remove ${line.name} from the bill`}
        className="flex h-11 w-11 items-center justify-center rounded text-muted hover:bg-danger-tint hover:text-danger focus-visible:outline-2 focus-visible:outline-brand"
      >
        <Trash2 className="h-4 w-4" />
      </button>
    </div>
  )
}

function TotalRow({
  label,
  value,
  negate = false,
}: {
  label: string
  value: { toNumber(): number } | number
  negate?: boolean
}) {
  const num = typeof value === 'number' ? value : value.toNumber()
  const display = negate ? -Math.abs(num) : num
  return (
    <div className="flex justify-between text-muted">
      <span>{label}</span>
      <span className="money">{display < 0 ? '-' : ''}₹{Math.abs(display).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
    </div>
  )
}
