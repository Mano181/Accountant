'use client'

import { useActionState, useEffect } from 'react'
import { toast } from 'sonner'
import { idleState, type ActionState } from '@/lib/action-result'
import { PAYMENT_MODE_LABEL } from '@/lib/invoice-display'
import { Button, Field, Input, Select, FormError } from './ui'
import { AccountSelect } from './account-select'

interface PaymentFormProps {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>
  targetId: string
  dueAmount: string
  today: string
  idField?: string
  amountLabel?: string
  accounts?: { id: string; name: string }[]
}

export function PaymentForm({
  action,
  targetId,
  dueAmount,
  today,
  idField = 'invoiceId',
  amountLabel = 'Amount received',
  accounts,
}: PaymentFormProps) {
  const [state, formAction, pending] = useActionState(action, idleState)
  const errors = state.status === 'error' ? state.fieldErrors : undefined

  useEffect(() => {
    if (state.status === 'success' && state.message) {
      toast.success(state.message)
    }
  }, [state])

  return (
    <form action={formAction} className="grid gap-4">
      <input type="hidden" name={idField} value={targetId} />
      <FormError
        message={state.status === 'error' && !errors ? state.message : undefined}
      />

      <Field
        label={amountLabel}
        htmlFor="amount"
        error={errors?.amount}
        hint="Defaults to the full balance."
      >
        <Input
          id="amount"
          name="amount"
          type="number"
          step="0.01"
          min="0.01"
          max={dueAmount}
          defaultValue={dueAmount}
          required
        />
      </Field>

      <Field label="Date" htmlFor="date" error={errors?.date}>
        <Input
          id="date"
          name="date"
          type="date"
          defaultValue={today}
          required
        />
      </Field>

      <Field label="Mode" htmlFor="mode" error={errors?.mode}>
        <Select id="mode" name="mode" defaultValue="CASH">
          {(Object.entries(PAYMENT_MODE_LABEL) as [string, string][]).map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </Select>
      </Field>

      <AccountSelect accounts={accounts} />

      <Field
        label="Reference"
        htmlFor="reference"
        error={errors?.reference}
        hint="UTR, cheque no."
      >
        <Input
          id="reference"
          name="reference"
          maxLength={100}
        />
      </Field>

      {state.status === 'success' && state.message && (
        <p className="text-sm text-positive">{state.message}</p>
      )}

      <Button type="submit" className="w-full" disabled={pending}>
        {pending ? 'Recording…' : 'Record payment'}
      </Button>
    </form>
  )
}
