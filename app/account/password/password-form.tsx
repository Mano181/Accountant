'use client'

import { useActionState } from 'react'
import { idleState } from '@/lib/action-result'
import { changePasswordAction } from './actions'
import { Button, Field, Input, FormError } from '@/components/ui'

export function PasswordForm() {
  const [state, formAction, pending] = useActionState(changePasswordAction, idleState)
  const errors = state.status === 'error' ? state.fieldErrors : undefined

  return (
    <form action={formAction} data-status={state.status} className="grid gap-4">
      <FormError message={state.status === 'error' && !errors ? state.message : undefined} />
      <Field label="Current password" htmlFor="current" error={errors?.current} required>
        <Input id="current" name="current" type="password" autoComplete="current-password" required />
      </Field>
      <Field label="New password" htmlFor="next" error={errors?.next} hint="At least 8 characters." required>
        <Input id="next" name="next" type="password" autoComplete="new-password" minLength={8} required />
      </Field>
      <Field label="Confirm new password" htmlFor="confirm" error={errors?.confirm} required>
        <Input id="confirm" name="confirm" type="password" autoComplete="new-password" required />
      </Field>
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending ? 'Saving…' : 'Change password'}
        </Button>
      </div>
    </form>
  )
}
