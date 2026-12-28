'use client'

import { useActionState, useState } from 'react'
import { idleState, type ActionState } from '@/lib/action-result'
import { PAYMENT_MODE_LABEL } from '@/lib/invoice-display'
import { Button, Field, FormError, Input, Select } from './ui'

interface Props {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>
  direction: 'in' | 'out'
  accounts: { id: string; name: string }[]
  defaults: { date: string; amount: string; mode: keyof typeof PAYMENT_MODE_LABEL; accountId: string; reference: string }
  returnTo?: string
}

export function PaymentEditForm({ action, direction, accounts, defaults, returnTo }: Props) {
  const [state, formAction, pending] = useActionState(action, idleState)
  const errors = state.status === 'error' ? state.fieldErrors : undefined
  const [mode, setMode] = useState(defaults.mode)
  const [accountId, setAccountId] = useState(defaults.accountId)

  return (
    <form action={formAction} data-status={state.status} className="grid gap-4">
      <FormError message={state.status === 'error' && !errors ? state.message : undefined} />
      {returnTo && <input type="hidden" name="returnTo" value={returnTo} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Amount" htmlFor="amount" error={errors?.amount} required>
          <Input id="amount" name="amount" type="number" inputMode="decimal" step="0.01" min="0.01" defaultValue={defaults.amount} required />
        </Field>
        <Field label="Date" htmlFor="date" error={errors?.date} required>
          <Input id="date" name="date" type="date" defaultValue={defaults.date} required />
        </Field>
        <Field label={direction === 'in' ? 'Received by' : 'Paid by'} htmlFor="mode" error={errors?.mode}>
          <Select
            id="mode"
            name="mode"
            value={mode}
            onChange={(e) => {
              setMode(e.target.value as Props['defaults']['mode'])
              // The old account belonged to the old mode (cash sits in Cash, UPI in the bank)
              setAccountId('')
            }}
          >
            {Object.entries(PAYMENT_MODE_LABEL).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </Select>
        </Field>
        {accounts.length > 1 && (
          <Field label="Account" htmlFor="accountId" hint="Automatic puts cash in Cash, and everything else in your main bank account.">
            <Select id="accountId" name="accountId" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              <option value="">Automatic</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </Select>
          </Field>
        )}
      </div>
      <Field label="Reference" htmlFor="reference" error={errors?.reference} hint="Optional. UTR or cheque number.">
        <Input id="reference" name="reference" maxLength={100} defaultValue={defaults.reference} />
      </Field>
      <Button type="submit" disabled={pending} className="sm:justify-self-end">{pending ? 'Saving…' : 'Save changes'}</Button>
    </form>
  )
}
