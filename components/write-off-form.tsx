'use client'

import { useActionState, useEffect } from 'react'
import { toast } from 'sonner'
import { idleState, type ActionState } from '@/lib/action-result'
import { Button, Field, FormError, Input } from './ui'

/** Owner-only: write part of what a customer owes off as a bad debt. */
export function WriteOffForm({ action, partyId, dueAmount, today }: {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>
  partyId: string
  dueAmount: string
  today: string
}) {
  const [state, formAction, pending] = useActionState(action, idleState)
  const errors = state.status === 'error' ? state.fieldErrors : undefined

  useEffect(() => {
    if (state.status === 'success' && state.message) toast.success(state.message)
  }, [state])

  return (
    <form action={formAction} data-status={state.status} className="grid gap-3">
      <input type="hidden" name="partyId" value={partyId} />
      <FormError message={state.status === 'error' && !errors ? state.message : undefined} />
      <Field label="Amount to write off (₹)" htmlFor="wo-amount" error={errors?.amount} hint={`At most ₹${dueAmount}. It settles the oldest invoices and counts as a loss.`}>
        <Input id="wo-amount" name="amount" type="number" step="0.01" min="0.01" max={dueAmount} required />
      </Field>
      <Field label="Date" htmlFor="wo-date" error={errors?.date}>
        <Input id="wo-date" name="date" type="date" defaultValue={today} required />
      </Field>
      <Field label="Note" htmlFor="wo-note" error={errors?.note}>
        <Input id="wo-note" name="note" maxLength={200} placeholder="Shop closed, cannot be recovered" />
      </Field>
      <Button type="submit" variant="secondary" disabled={pending}>{pending ? 'Saving…' : 'Write off'}</Button>
    </form>
  )
}
