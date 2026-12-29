'use client'

import { useActionState } from 'react'
import { useFormGuard } from '@/components/use-form-guard'
import { idleState, type ActionState } from '@/lib/action-result'
import { EXPENSE_CATEGORIES } from '@/lib/schemas/expense'
import { PAYMENT_MODE_LABEL } from '@/lib/invoice-display'
import { Button, Field, Input, Textarea, Select, FormError } from './ui'
import { AccountSelect } from './account-select'

type DefaultValues = {
  date: string
  category: string
  amount: string
  mode: string
  gstAmt?: string
  isInterState?: boolean
  note: string
}

type Props = {
  /** Show a "Save & new" button (create screens only). */
  saveAndNew?: boolean
  today: string
  accounts?: { id: string; name: string }[]
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>
  defaultValues?: DefaultValues
}

export function ExpenseForm({ saveAndNew, today, action, defaultValues, accounts }: Props) {
  const [state, formAction, pending] = useActionState(action, idleState)
  const formRef = useFormGuard()
  const errors = state.status === 'error' ? state.fieldErrors : undefined

  return (
    <form ref={formRef} action={formAction} data-status={state.status} className="grid gap-4">
      <FormError message={state.status === 'error' && !errors ? state.message : undefined} />

      <div className="grid grid-cols-2 gap-4">
        <Field label="Date" htmlFor="date" error={errors?.date} required>
          <Input id="date" name="date" type="date" defaultValue={defaultValues?.date ?? today} required />
        </Field>
        <Field label="Amount" htmlFor="amount" error={errors?.amount} required>
          <Input id="amount" name="amount" type="number" step="0.01" min="0.01" defaultValue={defaultValues?.amount} autoFocus={!defaultValues} required />
        </Field>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <Field label="Category" htmlFor="category" error={errors?.category} required>
          <Input
            id="category"
            name="category"
            list="expense-categories"
            maxLength={60}
            defaultValue={defaultValues?.category}
            required
          />
          <datalist id="expense-categories">
            {EXPENSE_CATEGORIES.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </Field>
        <Field
          label="GST in this amount"
          htmlFor="gstAmt"
          error={errors?.gstAmt}
          hint="Optional. If the bill shows GST you can claim, enter it here. It is claimed as input credit, not counted as a cost."
        >
          <Input id="gstAmt" name="gstAmt" type="number" step="0.01" min="0" defaultValue={defaultValues?.gstAmt && defaultValues.gstAmt !== '0' ? defaultValues.gstAmt : ''} />
        </Field>

        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" name="isInterState" defaultChecked={defaultValues?.isInterState} className="accent-brand" />
          The GST on this bill is IGST (billed from another state)
        </label>

        <Field label="Paid by" htmlFor="mode" error={errors?.mode}>
          <Select id="mode" name="mode" defaultValue={defaultValues?.mode ?? 'CASH'}>
            {(Object.entries(PAYMENT_MODE_LABEL) as [string, string][]).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </Select>
        </Field>
      </div>

      <AccountSelect accounts={accounts} label="Paid from account" />

      <Field label="Note" htmlFor="note" error={errors?.note}>
        <Textarea id="note" name="note" maxLength={300} defaultValue={defaultValues?.note} />
      </Field>

      <Button type="submit" disabled={pending}>
        {pending ? 'Saving…' : defaultValues ? 'Save changes' : 'Add expense'}
      </Button>
      {saveAndNew && (
            <Button type="submit" name="saveAndNew" value="1" variant="secondary"  disabled={pending || false}>
              Save &amp; new
            </Button>
      )}
    </form>
  )
}
