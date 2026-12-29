'use client'

import { useActionState, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { idleState, type ActionState } from '@/lib/action-result'
import { Button, Field, Input, FormError } from './ui'
import { ModeSplitInput } from './mode-split-input'

interface PaymentFormProps {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>
  targetId: string
  dueAmount: string
  today: string
  idField?: string
  amountLabel?: string
  /** 'in' for money received from a customer, 'out' for money paid to a supplier. */
  direction?: 'in' | 'out'
  accounts?: { id: string; name: string }[]
}

export function PaymentForm({
  action,
  targetId,
  dueAmount,
  today,
  idField = 'invoiceId',
  amountLabel = 'Amount received',
  direction = 'in',
  accounts,
}: PaymentFormProps) {
  const router = useRouter()
  const [state, formAction, pending] = useActionState(action, idleState)
  const errors = state.status === 'error' ? state.fieldErrors : undefined
  const [showDetails, setShowDetails] = useState(false)
  const detailsOpen = showDetails || Boolean(errors?.date)
  const [date, setDate] = useState(today)
  const summary = date === today ? 'Today' : new Date(`${date}T00:00:00`).toLocaleDateString('en-IN')

  useEffect(() => {
    if (state.status === 'success' && state.message) {
      toast.success(state.message)
      router.refresh() // the due amount and status on the page behind are now stale
    }
  }, [state, router])

  return (
    <form action={formAction} data-status={state.status} className="grid gap-4">
      <input type="hidden" name={idField} value={targetId} />
      <FormError
        message={state.status === 'error' && !errors ? state.message : undefined}
      />

      <div className="grid gap-1.5">
        <p className="text-sm font-medium">{amountLabel}</p>
        <ModeSplitInput key={dueAmount} total={dueAmount} direction={direction} accounts={accounts} error={errors?.amount} />
        <p className="text-xs text-muted">Defaults to the full balance. Tap + Split to take part in another mode.</p>
      </div>

      {/* Today unless changed; the date field stays in the form either way */}
      {!detailsOpen && (
        <div className="flex items-center justify-between gap-2 rounded-md bg-canvas px-3 py-2 text-sm">
          <span>{summary}</span>
          <button type="button" className="text-sm font-medium text-brand hover:underline" onClick={() => setShowDetails(true)}>
            Change
          </button>
        </div>
      )}
      <div className={detailsOpen ? 'grid gap-4' : 'hidden'}>
        <Field label="Date" htmlFor="date" error={errors?.date}>
          <Input
            id="date"
            name="date"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            required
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
