'use client'

import { useActionState, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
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
  const router = useRouter()
  const [state, formAction, pending] = useActionState(action, idleState)
  const errors = state.status === 'error' ? state.fieldErrors : undefined
  const [showDetails, setShowDetails] = useState(false)
  const detailsOpen = showDetails || Boolean(errors?.date || errors?.mode || errors?.reference)
  const [date, setDate] = useState(today)
  const [mode, setMode] = useState('CASH')
  const [accountId, setAccountId] = useState('')
  const accountName =
    accounts?.find((a) => a.id === accountId)?.name ?? (mode === 'CASH' ? 'Cash account' : 'Bank account')
  const summary = `${date === today ? 'Today' : new Date(`${date}T00:00:00`).toLocaleDateString('en-IN')} · ${PAYMENT_MODE_LABEL[mode as keyof typeof PAYMENT_MODE_LABEL] ?? mode} · ${accountName}`

  useEffect(() => {
    if (state.status === 'success' && state.message) {
      toast.success(state.message)
      router.refresh() // the due amount and status on the page behind are now stale
    }
  }, [state, router])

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

      {/* The usual answers (today, cash, automatic account) as one line; the fields stay in the form either way */}
      {!detailsOpen && (
        <div className="flex items-center justify-between gap-2 rounded-md bg-canvas px-3 py-2 text-sm">
          <span>{summary}</span>
          <button type="button" className="text-sm font-medium text-brand hover:underline" onClick={() => setShowDetails(true)}>
            Change
          </button>
        </div>
      )}
      <div
        className={detailsOpen ? 'grid gap-4' : 'hidden'}
        onChange={(e) => {
          const t = e.target as HTMLInputElement
          if (t.name === 'date') setDate(t.value)
          else if (t.name === 'mode') setMode(t.value)
          else if (t.name === 'accountId') setAccountId(t.value)
        }}
      >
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
      </div>

      {state.status === 'success' && state.message && (
        <p className="text-sm text-positive">{state.message}</p>
      )}

      <Button type="submit" className="w-full" disabled={pending}>
        {pending ? 'Recording…' : 'Record payment'}
      </Button>
    </form>
  )
}
