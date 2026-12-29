'use client'

import { useActionState } from 'react'
import { idleState } from '@/lib/action-result'
import { addStaffAction, setBooksLockAction } from './actions'
import { Button, Field, Input, FormError } from '@/components/ui'

export function AddStaffForm() {
  const [state, formAction, pending] = useActionState(addStaffAction, idleState)
  const errors = state.status === 'error' ? state.fieldErrors : undefined
  return (
    <form action={formAction} data-status={state.status} className="grid gap-4">
      <FormError message={state.status === 'error' && !errors ? state.message : undefined} />
      {state.status === 'success' && <p className="text-sm text-positive" role="status">{state.message}</p>}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field label="Name" htmlFor="name" error={errors?.name} required>
          <Input id="name" name="name" required />
        </Field>
        <Field label="Email" htmlFor="email" error={errors?.email} required>
          <Input id="email" name="email" type="email" required />
        </Field>
        <Field label="Temporary password" htmlFor="password" error={errors?.password} hint="They must change it on first sign-in." required>
          <Input id="password" name="password" type="text" minLength={8} autoComplete="off" required />
        </Field>
      </div>
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>{pending ? 'Adding…' : 'Add staff member'}</Button>
      </div>
    </form>
  )
}

export function BooksLockForm({ current }: { current: string }) {
  const [state, formAction, pending] = useActionState(setBooksLockAction, idleState)
  const errors = state.status === 'error' ? state.fieldErrors : undefined
  return (
    <form action={formAction} data-status={state.status} className="flex flex-wrap items-end gap-3">
      <Field label="Lock books through" htmlFor="lockedThrough" error={errors?.lockedThrough} hint="Leave blank to unlock.">
        <Input id="lockedThrough" name="lockedThrough" type="date" defaultValue={current} />
      </Field>
      <Button type="submit" disabled={pending}>{pending ? 'Saving…' : 'Save'}</Button>
      {state.status === 'success' && <span className="text-sm text-positive" role="status">{state.message}</span>}
      {state.status === 'error' && !errors && <span className="text-sm text-danger">{state.message}</span>}
    </form>
  )
}
