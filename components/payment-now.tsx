'use client'

import { useState } from 'react'
import { PAYMENT_MODE_LABEL } from '@/lib/invoice-display'
import { Checkbox, Field, Input, Select } from './ui'

interface Props {
  /** 'received' for a sale (customer pays us), 'paid' for a purchase (we pay the supplier). */
  kind: 'received' | 'paid'
  /** The bill total; the amount defaults to it and can't go above it. */
  total: string
  accounts?: { id: string; name: string }[]
  error?: string
}

/**
 * "Received now" / "Paid now": collapsed until ticked. Fields are named receivedNow/receivedAmount/...
 * or paidNow/paidAmount/... and are only in the form while ticked, so an untouched form posts none.
 */
export function PaymentNow({ kind, total, accounts, error }: Props) {
  const p = kind
  const [on, setOn] = useState(false)
  const [edited, setEdited] = useState<string | null>(null)
  const [mode, setMode] = useState('CASH')
  const totalNum = Number(total) || 0
  const amount = edited ?? total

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
          <Field label="Amount" htmlFor={`${p}Amount`} error={error} hint={`Up to the total, ₹${total}.`}>
            <Input
              id={`${p}Amount`}
              name={`${p}Amount`}
              type="number"
              step="0.01"
              min="0.01"
              max={totalNum > 0 ? total : undefined}
              value={amount}
              onChange={(e) => setEdited(e.target.value)}
            />
          </Field>
          <Field label="Mode" htmlFor={`${p}Mode`}>
            <Select id={`${p}Mode`} name={`${p}Mode`} value={mode} onChange={(e) => setMode(e.target.value)}>
              {(Object.entries(PAYMENT_MODE_LABEL) as [string, string][]).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </Select>
          </Field>
          {accounts && accounts.length > 1 && (
            <Field label={kind === 'received' ? 'Pay into account' : 'Pay from account'} htmlFor={`${p}AccountId`} hint="Leave on automatic unless you use more than one bank or UPI account.">
              <Select id={`${p}AccountId`} name={`${p}AccountId`} defaultValue="">
                <option value="">Automatic</option>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </Select>
            </Field>
          )}
          {mode !== 'CASH' && (
            <Field label="Reference" htmlFor={`${p}Reference`} hint="UTR, cheque no.">
              <Input id={`${p}Reference`} name={`${p}Reference`} maxLength={100} />
            </Field>
          )}
        </div>
      )}
    </div>
  )
}
