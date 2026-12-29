'use client'

import { useState } from 'react'
import { Trash2, Plus, Minus } from 'lucide-react'
import { formatINR } from '@/lib/gst'
import type { CartLine, InvoiceTotals } from './pos-terminal'
import { Th, Td, Button, inputStyles } from './ui'
import { cn } from '@/lib/utils'
import { factorOf, stockText } from '@/lib/units'

interface Props {
  lines: CartLine[]
  totals: InvoiceTotals
  isInterState: boolean
  isGst: boolean
  onQtyChange: (key: number, qty: number) => void
  onRateChange: (key: number, rate: number) => void
  onDiscountChange: (key: number, pct: number) => void
  onUnitChange: (key: number, unit: string) => void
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
  onUnitChange,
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
                    onUnitChange={onUnitChange}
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
                  onRateChange={onRateChange}
                  onUnitChange={onUnitChange}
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
            <span className="money">₹{formatINR(totals.total)}</span>
          </div>
        </div>
      )}

      {/* Checkout button */}
      <div className="border-t border-line p-3">
        <Button onClick={onCheckout} disabled={lines.length === 0} size="lg" className="w-full">Proceed to payment →</Button>
      </div>
    </div>
  )
}

/**
 * A number typed straight into the cart. What is being typed is kept as text until the box is left,
 * so "0.5" can be typed even though "0" on its own is not a valid quantity.
 */
function NumberBox({ value, label, valid, onChange, className }: {
  value: number
  label: string
  valid: (v: number) => boolean
  onChange: (v: number) => void
  className?: string
}) {
  const [text, setText] = useState<string | null>(null)
  return (
    <input
      type="number"
      inputMode="decimal"
      step="any"
      aria-label={label}
      value={text ?? String(value)}
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        setText(e.target.value)
        const v = parseFloat(e.target.value)
        if (valid(v)) onChange(v)
      }}
      onBlur={() => setText(null)}
      className={cn(inputStyles, className)}
    />
  )
}

/** Selling more than is in stock, counted in loose units. */
const short = (l: CartLine) => l.stockQty > 0 && l.qty * Number(factorOf(l.item, l.unit)) > l.stockQty
const stockLeft = (l: CartLine) => stockText(String(l.stockQty), l.item ?? { unit: l.unit })

/** Loose or by the box, for an item sold both ways. */
function UnitSwitch({ line, onUnitChange }: { line: CartLine; onUnitChange: (key: number, unit: string) => void }) {
  if (!line.item?.packUnit) return null
  return (
    <div role="group" aria-label={`Unit of ${line.name}`} className="mt-1 inline-flex overflow-hidden rounded-md border border-line text-xs">
      {[line.item.unit, line.item.packUnit].map((u) => (
        <button
          key={u}
          type="button"
          aria-pressed={line.unit === u}
          onClick={() => onUnitChange(line.key, u)}
          className={cn('min-h-9 px-3 font-medium focus-visible:outline-2 focus-visible:outline-brand md:min-h-7', line.unit === u ? 'bg-brand text-brand-fg' : 'text-muted hover:bg-canvas')}
        >
          {u}
        </button>
      ))}
    </div>
  )
}

function CartRow({
  line,
  onQtyChange,
  onRateChange,
  onDiscountChange,
  onUnitChange,
  onRemove,
}: {
  line: CartLine
  onQtyChange: (key: number, qty: number) => void
  onRateChange: (key: number, rate: number) => void
  onDiscountChange: (key: number, pct: number) => void
  onUnitChange: (key: number, unit: string) => void
  onRemove: (key: number) => void
}) {
  const lineTotal =
    line.rate * line.qty * (1 - line.discountPct / 100)

  return (
    <tr className={short(line) ? 'bg-warning-tint' : ''}>
      <td className="px-3 py-2">
        <div className="font-medium leading-tight">{line.name}</div>
        <UnitSwitch line={line} onUnitChange={onUnitChange} />
        {short(line) && (
          <div className="text-xs text-warning">Low stock: {stockLeft(line)} available</div>
        )}
        {line.rate === 0 && <div className="text-xs text-warning">No price. Enter a rate.</div>}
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
          <NumberBox
            value={line.qty}
            label={`Quantity of ${line.name}`}
            valid={(v) => v > 0}
            onChange={(v) => onQtyChange(line.key, v)}
            className="h-7 w-14 text-center sm:h-7"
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
        <NumberBox
          value={line.rate}
          label={`Rate of ${line.name}`}
          valid={(v) => v >= 0}
          onChange={(v) => onRateChange(line.key, v)}
          className="h-7 text-right sm:h-7"
        />
      </td>
      <td className="px-2 py-2">
        <NumberBox
          value={line.discountPct}
          label={`Discount % on ${line.name}`}
          valid={(v) => v >= 0 && v <= 100}
          onChange={(v) => onDiscountChange(line.key, v)}
          className="h-7 text-right sm:h-7"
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
  onRateChange,
  onUnitChange,
  onRemove,
}: {
  line: CartLine
  onQtyChange: (key: number, qty: number) => void
  onRateChange: (key: number, rate: number) => void
  onUnitChange: (key: number, unit: string) => void
  onRemove: (key: number) => void
}) {
  const lineTotal = line.rate * line.qty * (1 - line.discountPct / 100)
  const stepBtn = 'flex h-11 w-11 shrink-0 items-center justify-center rounded border border-line text-ink hover:bg-canvas focus-visible:outline-2 focus-visible:outline-brand'

  return (
    <div className={cn('grid gap-1 px-3 py-2', short(line) && 'bg-warning-tint')}>
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-sm font-medium leading-tight">{line.name}</div>
          <UnitSwitch line={line} onUnitChange={onUnitChange} />
          {line.discountPct > 0 && <div className="text-xs text-muted">{line.discountPct}% off</div>}
          {short(line) && (
            <div className="text-xs text-warning">Low: {stockLeft(line)} left</div>
          )}
          {line.rate === 0 && <div className="text-xs text-warning">No price. Enter a rate.</div>}
        </div>
        <button
          onClick={() => onRemove(line.key)}
          aria-label={`Remove ${line.name} from the bill`}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded text-muted hover:bg-danger-tint hover:text-danger focus-visible:outline-2 focus-visible:outline-brand"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
      <div className="flex items-center gap-1">
        <button onClick={() => onQtyChange(line.key, Math.max(1, line.qty - 1))} aria-label={`Decrease quantity of ${line.name}`} className={stepBtn}>
          <Minus className="h-3.5 w-3.5" />
        </button>
        <NumberBox
          value={line.qty}
          label={`Quantity of ${line.name}`}
          valid={(v) => v > 0}
          onChange={(v) => onQtyChange(line.key, v)}
          className="w-14 px-1 text-center"
        />
        <button onClick={() => onQtyChange(line.key, line.qty + 1)} aria-label={`Increase quantity of ${line.name}`} className={stepBtn}>
          <Plus className="h-3.5 w-3.5" />
        </button>
        <span className="mx-1 text-sm text-muted">× ₹</span>
        <NumberBox
          value={line.rate}
          label={`Rate of ${line.name}`}
          valid={(v) => v >= 0}
          onChange={(v) => onRateChange(line.key, v)}
          className="w-20 px-2 text-right"
        />
        <div className="money ml-auto text-right text-sm font-semibold">
          ₹{lineTotal.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
        </div>
      </div>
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
