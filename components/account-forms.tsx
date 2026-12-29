'use client'

import { useActionState } from 'react'
import { idleState } from '@/lib/action-result'
import { createAccountAction, transferMoneyAction } from '@/app/(app)/accounts/actions'
import { Button, Field, Input, Select, FormError } from './ui'

export function AddAccountForm() {
  const [state, formAction, pending] = useActionState(createAccountAction, idleState)
  const errors = state.status === 'error' ? state.fieldErrors : undefined
  return (
    <form action={formAction} data-status={state.status} className="grid gap-4">
      <FormError message={state.status === 'error' && !errors ? state.message : undefined} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field label="Account name" htmlFor="acc-name" error={errors?.name} required>
          <Input id="acc-name" name="name" maxLength={60} placeholder="HDFC current account" required />
        </Field>
        <Field label="Type" htmlFor="acc-type">
          <Select id="acc-type" name="type" defaultValue="BANK">
            <option value="BANK">Bank or UPI</option>
            <option value="CASH">Cash</option>
          </Select>
        </Field>
        <Field label="Balance when you started" htmlFor="acc-open" error={errors?.openingBalance} hint="Optional.">
          <Input id="acc-open" name="openingBalance" type="number" step="0.01" min="0" defaultValue="0" />
        </Field>
      </div>
      <div className="flex items-center justify-end gap-3">
        {state.status === 'success' && <span className="text-sm text-positive" role="status">{state.message}</span>}
        <Button type="submit" disabled={pending}>{pending ? 'Adding…' : 'Add account'}</Button>
      </div>
    </form>
  )
}

export function TransferForm({ accounts, today }: { accounts: { id: string; name: string }[]; today: string }) {
  const [state, formAction, pending] = useActionState(transferMoneyAction, idleState)
  const errors = state.status === 'error' ? state.fieldErrors : undefined
  return (
    <form action={formAction} data-status={state.status} className="grid gap-4">
      <FormError message={state.status === 'error' && !errors ? state.message : undefined} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
        <Field label="From" htmlFor="tr-from" error={errors?.fromAccountId} required>
          <Select id="tr-from" name="fromAccountId" defaultValue={accounts[0]?.id} required>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </Select>
        </Field>
        <Field label="To" htmlFor="tr-to" error={errors?.toAccountId} required>
          <Select id="tr-to" name="toAccountId" defaultValue={accounts[1]?.id ?? accounts[0]?.id} required>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </Select>
        </Field>
        <Field label="Amount" htmlFor="tr-amount" error={errors?.amount} required>
          <Input id="tr-amount" name="amount" type="number" step="0.01" min="0.01" required />
        </Field>
        <Field label="Date" htmlFor="tr-date" error={errors?.date} required>
          <Input id="tr-date" name="date" type="date" defaultValue={today} required />
        </Field>
      </div>
      <Field label="Note" htmlFor="tr-note" error={errors?.note} hint="Optional, for example “Deposited the day's cash”.">
        <Input id="tr-note" name="note" maxLength={200} />
      </Field>
      <div className="flex items-center justify-end gap-3">
        {state.status === 'success' && <span className="text-sm text-positive" role="status">{state.message}</span>}
        <Button type="submit" disabled={pending}>{pending ? 'Moving…' : 'Move money'}</Button>
      </div>
    </form>
  )
}
