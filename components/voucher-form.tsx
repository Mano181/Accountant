'use client'

import { useActionState } from 'react'
import { type ActionState, idleState } from '@/lib/action-result'
import { useFormGuard } from '@/components/use-form-guard'
import { Button, Field, FormError, Input, Select } from './ui'

type Kind = 'CAPITAL_IN' | 'DRAWINGS' | 'OTHER_INCOME'

const COPY: Record<Kind, { amount: string; account: string; button: string }> = {
  CAPITAL_IN: { amount: 'Amount put in', account: 'Money went into', button: 'Record capital' },
  DRAWINGS: { amount: 'Amount taken out', account: 'Money came out of', button: 'Record drawings' },
  OTHER_INCOME: { amount: 'Amount received', account: 'Money went into', button: 'Record income' },
}

export function VoucherForm({ kind, today, accounts, categories, action }: {
  kind: Kind
  today: string
  accounts: { id: string; name: string }[]
  categories: string[]
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>
}) {
  const [state, formAction, pending] = useActionState(action, idleState)
  const formRef = useFormGuard()
  const errors = state.status === 'error' ? state.fieldErrors : undefined
  const copy = COPY[kind]

  return (
    <form ref={formRef} action={formAction} data-status={state.status} className="grid gap-4">
      <FormError message={state.status === 'error' ? state.message : undefined} />
      <input type="hidden" name="kind" value={kind} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Date" htmlFor="date" error={errors?.date} required>
          <Input id="date" name="date" type="date" defaultValue={today} required />
        </Field>
        <Field label={copy.amount} htmlFor="amount" error={errors?.amount} required>
          <Input id="amount" name="amount" type="number" step="0.01" min="0.01" autoFocus required />
        </Field>
      </div>
      {accounts.length > 0 && (
        <Field label={copy.account} htmlFor="accountId">
          <Select id="accountId" name="accountId" defaultValue={accounts[0].id}>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>{a.name}</option>
            ))}
          </Select>
        </Field>
      )}
      {kind === 'OTHER_INCOME' && (
        <Field label="What was it for?" htmlFor="category" error={errors?.category} required hint="For example interest received, commission, scrap sale.">
          <Input id="category" name="category" list="income-categories" maxLength={60} required />
          <datalist id="income-categories">
            {categories.map((c) => <option key={c} value={c} />)}
          </datalist>
        </Field>
      )}
      <Field label="Note" htmlFor="narration" error={errors?.narration}>
        <Input id="narration" name="narration" maxLength={200} />
      </Field>
      <Button type="submit" disabled={pending}>{pending ? 'Saving…' : copy.button}</Button>
    </form>
  )
}
