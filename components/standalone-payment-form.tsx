'use client'

import { useState, useActionState, useEffect } from 'react'
import { idleState, type ActionState } from '@/lib/action-result'
import { Button, Field, Input, Select, FormError } from './ui'
import { PartyPicker } from './party-picker'
import { AccountSelect } from './account-select'

interface OutstandingDoc {
  id: string
  number: string
  date: string
  total: string
  outstanding: string
}

interface AllocRow {
  on: boolean
  amount: string
}

interface Props {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>
  parties: { id: string; name: string }[]
  today: string
  variant?: 'payment-in' | 'payment-out'
  accounts?: { id: string; name: string }[]
  /** Customer or supplier to start with (e.g. from the command palette). */
  initialPartyId?: string
}

export function StandalonePaymentForm({ action, parties, today, variant = 'payment-in', accounts, initialPartyId }: Props) {
  const [state, formAction, pending] = useActionState(action, idleState)
  const errors = state.status === 'error' ? state.fieldErrors : undefined

  const [partyId, setPartyId] = useState(initialPartyId ?? '')
  const [docs, setDocs] = useState<OutstandingDoc[]>([])
  const [allocs, setAllocs] = useState<Record<string, AllocRow>>({})
  const [loading, setLoading] = useState(false)
  const [extraAmount, setExtraAmount] = useState('')
  const [discountStr, setDiscountStr] = useState('')

  const endpoint =
    variant === 'payment-out'
      ? '/api/purchases/outstanding'
      : '/api/invoices/outstanding'

  useEffect(() => {
    if (!partyId) {
      setDocs([])
      setAllocs({})
      setExtraAmount('')
      return
    }
    setLoading(true)
    fetch(`${endpoint}?partyId=${partyId}`)
      .then((r) => r.json())
      .then((data: OutstandingDoc[]) => {
        setDocs(data)
        const a: Record<string, AllocRow> = {}
        data.forEach((d) => {
          a[d.id] = { on: true, amount: d.outstanding }
        })
        setAllocs(a)
        setExtraAmount('')
      })
      .catch(() => setDocs([]))
      .finally(() => setLoading(false))
  }, [partyId, endpoint])

  const allocTotal = docs.reduce((sum, doc) => {
    const row = allocs[doc.id]
    if (!row?.on) return sum
    return sum + (parseFloat(row.amount) || 0)
  }, 0)

  const extra = parseFloat(extraAmount) || 0
  const total = allocTotal + extra
  // A supplier may knock something off: it settles the bills but no money moves for it
  const discount = variant === 'payment-out' ? Math.min(Math.max(parseFloat(discountStr) || 0, 0), total) : 0
  const pay = Math.round((total - discount) * 100) / 100

  const checkedAllocs = docs.filter((d) => {
    const row = allocs[d.id]
    return row?.on && parseFloat(row.amount) > 0
  })

  function toggleDoc(id: string, checked: boolean) {
    setAllocs((prev) => {
      const doc = docs.find((d) => d.id === id)
      return {
        ...prev,
        [id]: { on: checked, amount: checked ? (doc?.outstanding ?? '0') : '0' },
      }
    })
  }

  function setAllocAmount(id: string, amount: string) {
    setAllocs((prev) => ({ ...prev, [id]: { ...prev[id], amount } }))
  }

  const docLabel = variant === 'payment-out' ? 'purchase' : 'invoice'
  const totalLabel = variant === 'payment-out' ? 'Total payment out' : 'Total payment in'

  return (
    <form action={formAction} className="grid gap-4">
      <FormError message={state.status === 'error' ? state.message : undefined} />

      {/* Hidden fields */}
      <input type="hidden" name="amount" value={pay > 0 ? pay.toFixed(2) : '0'} />
      {discount > 0 && <input type="hidden" name="discount" value={discount.toFixed(2)} />}
      {checkedAllocs.map((doc) => (
        <input
          key={doc.id}
          type="hidden"
          name={`alloc_${doc.id}`}
          value={(parseFloat(allocs[doc.id]?.amount) || 0).toFixed(2)}
        />
      ))}

      <Field label="Party" htmlFor="partyId" error={errors?.partyId} required>
        <PartyPicker
          id="partyId"
          parties={parties}
          value={partyId}
          onChange={(id) => setPartyId(id)}
          kind={variant === 'payment-in' ? 'CUSTOMER' : 'SUPPLIER'}
          required
        />
      </Field>

      <div className="grid grid-cols-2 gap-3">
        <Field label="Date" htmlFor="date" error={errors?.date} required>
          <Input id="date" name="date" type="date" defaultValue={today} required />
        </Field>

        <Field label="Mode" htmlFor="mode" error={errors?.mode}>
          <Select id="mode" name="mode">
            <option value="CASH">Cash</option>
            <option value="UPI">UPI</option>
            <option value="BANK">Bank transfer</option>
            <option value="CHEQUE">Cheque</option>
            <option value="OTHER">Other</option>
          </Select>
        </Field>
      </div>

      <AccountSelect accounts={accounts} label={variant === 'payment-out' ? 'Pay from account' : 'Pay into account'} />

      <Field
        label="Reference"
        htmlFor="reference"
        hint={variant === 'payment-out' ? 'Optional. A cheque shows under "Cheques you issued" until it clears.' : 'Optional — cheque no., UPI ref, etc.'}
      >
        <Input id="reference" name="reference" type="text" placeholder="Reference number" />
      </Field>

      {/* Outstanding documents */}
      {partyId && (
        <div className="rounded-md border border-line overflow-hidden">
          <div className="px-3 py-2 bg-canvas border-b border-line">
            <p className="text-xs font-medium text-muted uppercase tracking-wide">
              Outstanding {docLabel}s
            </p>
          </div>

          {loading && (
            <p className="px-3 py-3 text-sm text-muted">Loading…</p>
          )}

          {!loading && docs.length === 0 && (
            <p className="px-3 py-3 text-sm text-muted">
              No outstanding {docLabel}s. Enter an amount below to record as credit.
            </p>
          )}

          {!loading && docs.map((doc) => {
            const row = allocs[doc.id] ?? { on: false, amount: '0' }
            return (
              <div
                key={doc.id}
                className="flex items-center gap-3 px-3 py-2 border-b border-line last:border-0"
              >
                <input
                  type="checkbox"
                  checked={row.on}
                  onChange={(e) => toggleDoc(doc.id, e.target.checked)}
                  className="accent-brand shrink-0"
                  id={`chk-${doc.id}`}
                />
                <label htmlFor={`chk-${doc.id}`} className="flex-1 min-w-0 cursor-pointer">
                  <span className="text-sm font-medium">{doc.number}</span>
                  <span className="ml-2 text-xs text-muted">
                    {new Date(doc.date).toLocaleDateString('en-IN')} · Due ₹{Number(doc.outstanding).toLocaleString('en-IN')}
                  </span>
                </label>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  max={doc.total}
                  value={row.on ? row.amount : ''}
                  disabled={!row.on}
                  onChange={(e) => setAllocAmount(doc.id, e.target.value)}
                  className="w-28 text-right"
                  placeholder="0.00"
                />
              </div>
            )
          })}

          {!loading && (
            <div className="flex items-center gap-3 px-3 py-2 bg-canvas border-t border-line">
              <span className="flex-1 text-xs text-muted">
                Extra amount (unallocated credit)
              </span>
              <Input
                type="number"
                step="0.01"
                min="0"
                value={extraAmount}
                onChange={(e) => setExtraAmount(e.target.value)}
                className="w-28 text-right"
                placeholder="0.00"
              />
            </div>
          )}
        </div>
      )}

      {variant === 'payment-out' && partyId && !loading && (
        <Field label="Discount from the supplier (₹)" htmlFor="discountInput" error={errors?.discount} hint="Optional. Settles the bills but you pay that much less.">
          <Input id="discountInput" type="number" step="0.01" min="0" value={discountStr} onChange={(e) => setDiscountStr(e.target.value)} placeholder="0.00" />
        </Field>
      )}

      {/* Total summary */}
      {partyId && !loading && (
        <div className="grid gap-1 rounded-md bg-canvas px-3 py-2 text-sm">
          {discount > 0 && (
            <div className="flex justify-between text-muted">
              <span>Bills settled</span>
              <span>₹{total.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
            </div>
          )}
          {discount > 0 && (
            <div className="flex justify-between text-muted">
              <span>Less discount</span>
              <span>−₹{discount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
            </div>
          )}
          <div className="flex items-center justify-between font-semibold">
            <span>{totalLabel}</span>
            <span>₹{pay.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
          </div>
        </div>
      )}

      <Button type="submit" disabled={pending || pay <= 0}>
        {pending ? 'Saving…' : 'Record payment'}
      </Button>
      <Button type="submit" name="saveAndNew" value="1" variant="secondary" disabled={pending || pay <= 0}>
        Record &amp; new
      </Button>
      {total <= 0 && partyId && (
        <p className="text-xs text-muted text-center">
          Select at least one {docLabel} or enter an amount.
        </p>
      )}
    </form>
  )
}
