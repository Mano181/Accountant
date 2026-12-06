'use client'

import { useState } from 'react'
import Decimal from 'decimal.js'
import { Button, Input, Select } from './ui'

type Mode = 'CASH' | 'UPI' | 'BANK' | 'CHEQUE' | 'OTHER'

const MODES: { value: Mode; label: string }[] = [
  { value: 'CASH', label: 'Cash' },
  { value: 'UPI', label: 'UPI' },
  { value: 'BANK', label: 'Bank' },
  { value: 'CHEQUE', label: 'Cheque' },
]
const MAX_LINES = 4

interface Line {
  key: number
  mode: Mode
  /** null = follows the rest: the total less the other lines. Only the last line is ever null. */
  amount: string | null
  reference: string
  accountId: string
}

interface Props {
  /** What the lines should add up to; a single line follows it until edited. */
  total: string | number
  /** 'in' = money received (customer); 'out' = money paid (supplier). */
  direction?: 'in' | 'out'
  accounts?: { id: string; name: string }[]
  /** Name of the one hidden field that carries the JSON lines. */
  name?: string
  error?: string
  className?: string
}

const dec = (v: string | number | null | undefined) => {
  try {
    const d = new Decimal(v === null || v === undefined || v === '' ? 0 : v)
    return d.isFinite() ? d : new Decimal(0)
  } catch {
    return new Decimal(0)
  }
}
const fmt = (d: Decimal) => d.toNumber().toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/**
 * Payment mode chips with an amount per line and "+ Split", for taking one receipt (or payment)
 * across several modes. Serializes to ONE hidden field, `splits`, a JSON array of
 * {mode, amount, reference?, accountId?}; the server turns each line into its own payment.
 */
export function ModeSplitInput({ total, direction = 'in', accounts, name = 'splits', error, className }: Props) {
  const [lines, setLines] = useState<Line[]>([{ key: 1, mode: 'CASH', amount: null, reference: '', accountId: '' }])
  const [nextKey, setNextKey] = useState(2)
  const [showOther, setShowOther] = useState(false)

  const totalDec = dec(total)
  const explicit = (skip: number) => lines.reduce((s, l, i) => (i === skip || l.amount === null ? s : s.plus(dec(l.amount))), new Decimal(0))
  const effective = lines.map((l, i) => (l.amount === null ? Decimal.max(totalDec.minus(explicit(i)), 0) : dec(l.amount)))
  const sum = effective.reduce((s, x) => s.plus(x), new Decimal(0))
  const remaining = totalDec.minus(sum)
  const multiAccounts = (accounts?.length ?? 0) > 1

  const patch = (i: number, p: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...p } : l)))

  function addLine() {
    if (lines.length >= MAX_LINES) return
    // The line being split keeps what it shows now; the new last line takes the rest
    setLines((ls) => [
      ...ls.map((l, i) => (l.amount === null ? { ...l, amount: effective[i].toFixed(2) } : l)),
      { key: nextKey, mode: 'UPI', amount: null, reference: '', accountId: '' },
    ])
    setNextKey((k) => k + 1)
  }

  function removeLine(i: number) {
    setLines((ls) => {
      const rest = ls.filter((_, j) => j !== i)
      // The last line follows the remainder again, so the amounts still add up
      return rest.map((l, j) => (j === rest.length - 1 ? { ...l, amount: null } : l))
    })
  }

  const serialized = JSON.stringify(
    lines.flatMap((l, i) =>
      effective[i].greaterThan(0)
        ? [{
            mode: l.mode,
            amount: effective[i].toFixed(2),
            ...(l.mode !== 'CASH' && l.mode !== 'OTHER' && l.reference ? { reference: l.reference } : {}),
            ...(l.accountId ? { accountId: l.accountId } : {}),
          }]
        : [],
    ),
  )

  return (
    <div className={className ?? 'grid gap-3'}>
      <input type="hidden" name={name} value={serialized} />
      {lines.map((l, i) => {
        const needsRef = l.mode === 'CHEQUE' || l.mode === 'UPI' || l.mode === 'BANK'
        const id = `${name}-${l.key}`
        return (
          <div key={l.key} className="grid gap-2 rounded-md border border-line p-3">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Payment mode">
              {MODES.map((m) => (
                <button
                  key={m.value}
                  type="button"
                  aria-pressed={l.mode === m.value}
                  onClick={() => patch(i, { mode: m.value })}
                  className={`h-8 rounded-full border px-3 text-sm focus-visible:outline-2 focus-visible:outline-brand ${l.mode === m.value ? 'border-brand bg-brand text-brand-fg' : 'border-line bg-surface text-ink hover:bg-canvas'}`}
                >
                  {m.label}
                </button>
              ))}
              {(showOther || l.mode === 'OTHER') ? (
                <button
                  type="button"
                  aria-pressed={l.mode === 'OTHER'}
                  onClick={() => patch(i, { mode: 'OTHER' })}
                  className={`h-8 rounded-full border px-3 text-sm focus-visible:outline-2 focus-visible:outline-brand ${l.mode === 'OTHER' ? 'border-brand bg-brand text-brand-fg' : 'border-line bg-surface text-ink hover:bg-canvas'}`}
                >
                  Other
                </button>
              ) : (
                <button type="button" className="px-1 text-xs text-muted hover:underline" onClick={() => setShowOther(true)}>
                  more
                </button>
              )}
              {lines.length > 1 && (
                <button type="button" className="ml-auto text-xs text-danger hover:underline" onClick={() => removeLine(i)} aria-label={`Remove line ${i + 1}`}>
                  Remove
                </button>
              )}
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <label htmlFor={`${id}-amt`} className="text-sm font-medium">{lines.length > 1 ? `Amount ${i + 1}` : 'Amount'}</label>
                <Input
                  id={`${id}-amt`}
                  type="number"
                  step="0.01"
                  min="0"
                  inputMode="decimal"
                  value={l.amount ?? (effective[i].isZero() ? '' : effective[i].toFixed(2))}
                  placeholder="0.00"
                  onChange={(e) => patch(i, { amount: e.target.value })}
                />
              </div>
              {needsRef && (
                <div className="grid gap-1.5">
                  <label htmlFor={`${id}-ref`} className="text-sm font-medium">Reference</label>
                  <Input
                    id={`${id}-ref`}
                    maxLength={100}
                    value={l.reference}
                    placeholder={l.mode === 'CHEQUE' ? 'Cheque no.' : 'UTR / UPI ref'}
                    onChange={(e) => patch(i, { reference: e.target.value })}
                  />
                </div>
              )}
              {multiAccounts && (
                <div className="grid gap-1.5">
                  <label htmlFor={`${id}-acc`} className="text-sm font-medium">{direction === 'in' ? 'Pay into account' : 'Pay from account'}</label>
                  <Select id={`${id}-acc`} value={l.accountId} onChange={(e) => patch(i, { accountId: e.target.value })}>
                    <option value="">Automatic</option>
                    {accounts!.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </Select>
                </div>
              )}
            </div>
          </div>
        )
      })}
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        {lines.length < MAX_LINES ? (
          <Button type="button" variant="secondary" size="sm" onClick={addLine}>+ Split</Button>
        ) : <span />}
        {remaining.abs().greaterThanOrEqualTo(0.005) && (lines.length > 1 || remaining.isNegative()) ? (
          <span role="status" className={remaining.isNegative() ? 'font-medium text-danger' : 'text-muted'}>
            {remaining.isNegative() ? `Over by ₹${fmt(remaining.abs())}` : `Remaining ₹${fmt(remaining)}`}
          </span>
        ) : lines.length > 1 ? (
          <span role="status" className="text-positive">Adds up to ₹{fmt(totalDec)}</span>
        ) : null}
      </div>
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
    </div>
  )
}
