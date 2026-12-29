'use client'

import { useActionState } from 'react'
import { type ActionState, idleState } from '@/lib/action-result'
import { useFormGuard } from '@/components/use-form-guard'
import { Button, Field, FormError, Input, Select } from './ui'

export function AssetForm({ today, accounts, action }: {
  today: string
  accounts: { id: string; name: string }[]
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>
}) {
  const [state, formAction, pending] = useActionState(action, idleState)
  const formRef = useFormGuard()
  const errors = state.status === 'error' ? state.fieldErrors : undefined

  return (
    <form ref={formRef} action={formAction} data-status={state.status} className="grid gap-4">
      <FormError message={state.status === 'error' ? state.message : undefined} />
      <Field label="What is it?" htmlFor="name" error={errors?.name} required>
        <Input id="name" name="name" maxLength={150} placeholder="Delivery van" autoFocus required />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Bought on" htmlFor="date" error={errors?.date} required>
          <Input id="date" name="date" type="date" defaultValue={today} required />
        </Field>
        <Field label="Cost (₹)" htmlFor="cost" error={errors?.cost} required>
          <Input id="cost" name="cost" type="number" step="0.01" min="0.01" required />
        </Field>
        <Field label="Depreciation per year (%)" htmlFor="ratePct" error={errors?.ratePct} required hint="Ask your accountant. The income tax rate for vehicles is usually 15%, computers 40%.">
          <Input id="ratePct" name="ratePct" type="number" step="0.01" min="0" max="100" defaultValue="15" required />
        </Field>
        <Field label="Method" htmlFor="method" error={errors?.method}>
          <Select id="method" name="method" defaultValue="WDV">
            <option value="WDV">Reducing balance (% of value left)</option>
            <option value="SLM">Straight line (% of cost)</option>
          </Select>
        </Field>
      </div>
      {accounts.length > 0 && (
        <Field label="Paid from" htmlFor="accountId">
          <Select id="accountId" name="accountId" defaultValue={accounts[0].id}>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </Select>
        </Field>
      )}
      <Field label="Note" htmlFor="notes" error={errors?.notes}>
        <Input id="notes" name="notes" maxLength={300} />
      </Field>
      <Button type="submit" disabled={pending}>{pending ? 'Saving…' : 'Add asset'}</Button>
    </form>
  )
}
