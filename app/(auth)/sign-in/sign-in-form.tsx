'use client'

import { useActionState } from 'react'
import Link from 'next/link'
import { signInAction, signInWithGoogleAction } from '../actions'
import { idleState } from '@/lib/action-result'
import { Card, Button, Input, Field, FormError } from '@/components/ui'

export function SignInForm({ googleEnabled, registrationEnabled = true }: { googleEnabled: boolean; registrationEnabled?: boolean }) {
  const [state, action, pending] = useActionState(signInAction, idleState)
  const errors = state.status === 'error' ? state.fieldErrors : undefined

  return (
    <Card className="p-6">
      <h1 className="mb-1 text-xl font-semibold">Sign in</h1>
      <p className="mb-6 text-sm text-muted">Welcome back. Enter your details to continue.</p>

      <form action={action} data-status={state.status} className="grid gap-4">
        <FormError
          message={state.status === 'error' && !errors ? state.message : undefined}
        />
        <Field label="Email" htmlFor="email" error={errors?.email}>
          <Input
            id="email"
            name="email"
            type="email"
            placeholder="you@business.com"
            autoComplete="email"
            required
          />
        </Field>
        <Field label="Password" htmlFor="password" error={errors?.password}>
          <Input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
          />
        </Field>
        <Button type="submit" className="w-full" disabled={pending}>
          {pending ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>

      {googleEnabled && (
        <>
          <div className="my-4 flex items-center gap-3">
            <div className="flex-1 border-t border-line" />
            <span className="text-xs text-muted">or</span>
            <div className="flex-1 border-t border-line" />
          </div>
          <form action={signInWithGoogleAction}>
            <Button type="submit" variant="secondary" className="w-full">
              Continue with Google
            </Button>
          </form>
        </>
      )}

      {registrationEnabled && (
        <p className="mt-4 text-center text-sm text-muted">
          New here?{' '}
          <Link href="/sign-up" className="font-medium text-brand hover:underline">
            Create an account
          </Link>
        </p>
      )}
    </Card>
  )
}
