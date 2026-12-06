'use client'

import { useState } from 'react'
import { Checkbox } from './ui'
import { ModeSplitInput } from './mode-split-input'

interface Props {
  /** 'received' for a sale (customer pays us), 'paid' for a purchase (we pay the supplier). */
  kind: 'received' | 'paid'
  /** The bill total; the amount defaults to it and can't go above it. */
  total: string
  accounts?: { id: string; name: string }[]
  error?: string
}

/**
 * "Received now" / "Paid now": collapsed until ticked. The flag (receivedNow / paidNow) and the
 * `splits` lines (one per mode) are only in the form while ticked, so an untouched form posts none.
 */
export function PaymentNow({ kind, total, accounts, error }: Props) {
  const p = kind
  const [on, setOn] = useState(false)

  const title = kind === 'received' ? 'Received now' : 'Paid now'
  const blurb =
    kind === 'received'
      ? 'The customer pays at the counter: record the payment with this invoice.'
      : 'You pay the supplier now: record the payment with this bill.'

  return (
    <div className="mt-4 rounded-md border border-line p-3">
      <label className="flex cursor-pointer items-start gap-2 text-sm">
        <Checkbox checked={on} onCheckedChange={(c) => setOn(c === true)} className="mt-0.5" aria-label={title} />
        <span>
          <span className="font-medium">{title}</span>
          <span className="block text-xs text-muted">{blurb}</span>
        </span>
      </label>
      {on && (
        <div className="mt-3 grid gap-3">
          <input type="hidden" name={`${p}Now`} value="1" />
          <ModeSplitInput total={total} direction={kind === 'received' ? 'in' : 'out'} accounts={accounts} error={error} />
        </div>
      )}
    </div>
  )
}
