'use client'

import { useEffect, useState } from 'react'
import { billProfit } from '@/lib/bill-profit'
import { formatRupees } from '@/lib/gst'
import type { LastRate, LastRates } from '@/lib/last-rates'
import { cn } from '@/lib/utils'
import { HelpHint } from './ui'

const NONE: LastRates = { party: {}, anyone: {} }

/** Last sale rates for the chosen customer. Empty until loaded, and when offline: billing never waits for it. */
export function useLastRates(partyId: string, excludeInvoiceId?: string): LastRates {
  const [rates, setRates] = useState<LastRates>(NONE)
  useEffect(() => {
    const ctl = new AbortController()
    setRates((r) => ({ party: {}, anyone: r.anyone })) // never show the previous customer's rates
    const sp = new URLSearchParams({ ...(partyId && { party: partyId }), ...(excludeInvoiceId && { exclude: excludeInvoiceId }) })
    fetch(`/api/items/last-rates?${sp}`, { signal: ctl.signal })
      .then((r) => (r.ok ? r.json() : NONE))
      .then(setRates)
      .catch(() => {})
    return () => ctl.abort()
  }, [partyId, excludeInvoiceId])
  return rates
}

const KEY = 'bill-show-profit'

/** Whether cost and profit are on screen; remembered on this device, for when a customer can see it. */
export function useShowProfit() {
  const [show, setShow] = useState(false)
  useEffect(() => {
    try { setShow(localStorage.getItem(KEY) !== '0') } catch { setShow(true) }
  }, [])
  const set = (v: boolean) => {
    setShow(v)
    try { localStorage.setItem(KEY, v ? '1' : '0') } catch { /* storage unavailable */ }
  }
  return [show, set] as const
}

interface LineHintProps {
  /** What this customer last paid, else what anyone last paid. */
  last?: LastRate
  lastIsOwn: boolean
  rate: string
  discountPct: string
  isGst: boolean
  onUse: (last: LastRate) => void
  /** Owner only: cost per unit, '' when not known. Leave out to hide cost and profit. */
  cost?: string
  taxable?: string
  qty: string
}

/** The small print under a bill line: last rate, cost and profit. */
export function LineHint({ last, lastIsOwn, rate, discountPct, isGst, onUse, cost, taxable, qty }: LineHintProps) {
  const same = last && Number(rate) === Number(last.rate) && Number(discountPct || 0) === Number(last.discountPct)
  const p = cost && taxable !== undefined ? billProfit([{ taxable, qty: qty || '0', cost }]) : null
  if (!last && cost === undefined) return null
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-3 text-xs text-muted">
      {last && (
        <span>
          {lastIsOwn ? 'Last' : 'Others paid'} <span className="money text-ink">{formatRupees(last.rate)}</span>
          {Number(last.discountPct) > 0 && ` less ${last.discountPct}%`}
          {last.isGst !== isGst && (last.isGst ? ' + GST' : ' on a non-GST bill')}
          {' '}on {new Date(`${last.date}T00:00:00Z`).toLocaleDateString('en-IN', { timeZone: 'UTC' })}
          {!same && (
            <button type="button" onClick={() => onUse(last)} aria-label={`Use the rate ${formatRupees(last.rate)}`} className="ml-1 inline-flex min-h-9 items-center px-1 font-medium text-brand hover:underline sm:min-h-0">
              Use
            </button>
          )}
        </span>
      )}
      {cost !== undefined && (
        cost === '' ? <span>Cost not known</span> : (
          <span>
            Cost <span className="money">{formatRupees(cost)}</span>
            {p && (
              <span className={cn('money ml-2 font-medium', p.profit.isNegative() ? 'text-danger' : 'text-positive')}>
                {p.profit.isNegative() ? 'Loss' : 'Profit'} {formatRupees(p.profit.abs())}
              </span>
            )}
          </span>
        )
      )}
    </div>
  )
}

/** Profit on the whole bill, for the owner, with a switch to hide it from a customer at the counter. */
export function BillProfit({ lines, show, onShow }: { lines: { taxable: string; qty: string; cost: string }[]; show: boolean; onShow: (v: boolean) => void }) {
  const p = billProfit(lines)
  return (
    <div className="mt-3 flex items-start justify-between gap-3 rounded-md bg-canvas px-3 py-2 text-sm">
      {show ? (
        <div>
          <span className="text-muted">{p.profit.isNegative() ? 'Loss' : 'Profit'} on this bill</span>
          <HelpHint text="Before GST, at what your stock costs today. Lines without a known cost are left out. Not printed, and staff never see it." />{' '}
          <span className={cn('money font-semibold', p.profit.isNegative() ? 'text-danger' : 'text-positive')}>
            {formatRupees(p.profit.abs())}{p.pct && ` (${p.pct.abs().toFixed(1)}%)`}
          </span>
          {p.unknown > 0 && <p className="text-xs text-muted">{p.unknown} line{p.unknown === 1 ? '' : 's'} without a known cost left out.</p>}
        </div>
      ) : (
        <span className="text-muted">Cost and profit are hidden.</span>
      )}
      <button type="button" onClick={() => onShow(!show)} aria-label={show ? 'Hide profit' : 'Show profit'} className="shrink-0 font-medium text-brand hover:underline">
        {show ? 'Hide' : 'Show'}
      </button>
    </div>
  )
}
