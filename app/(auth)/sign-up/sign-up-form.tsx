'use client'

import { useActionState } from 'react'
import Link from 'next/link'
import { signUpAction, signInWithGoogleAction } from '../actions'
import { idleState } from '@/lib/action-result'
import { Card, Button, Input, Field, FormError } from '@/components/ui'

export function SignUpForm({ googleEnabled }: { googleEnabled: boolean }) {
  const [state, action, pending] = useActionState(signUpAction, idleState)
  const errors = state.status === 'error' ? state.fieldErrors : undefined

  return (
    <Card className="p-6">
      <h1 className="mb-1 text-xl font-semibold">Create your account</h1>
      <p className="mb-6 text-sm text-muted">
        You&apos;ll set up your business details next.
      </p>

      <form action={action} data-status={state.status} className="grid gap-4">
        <FormError
          message={state.status === 'error' && !errors ? state.message : undefined}
        />
        <Field label="Your name" htmlFor="name" error={errors?.name} required>
          <Input
            id="name"
            name="name"
            placeholder="Priya Raman"
            autoComplete="name"
            required
          />
        </Field>
        <Field label="Email" htmlFor="email" error={errors?.email} required>
          <Input
            id="email"
            name="email"
            type="email"
            placeholder="you@business.com"
            autoComplete="email"
            required
          />
        </Field>
        <Field
          label="Password"
          htmlFor="password"
          error={errors?.password}
          hint="At least 8 characters."
          required
        >
          <Input
            id="password"
            name="password"
            type="password"
            minLength={8}
            autoComplete="new-password"
            required
          />
        </Field>
        <Button type="submit" className="w-full" disabled={pending}>
          {pending ? 'Creating account…' : 'Create account'}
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

      <p className="mt-4 text-center text-sm text-muted">
        Already have an account?{' '}
        <Link href="/sign-in" className="font-medium text-brand hover:underline">
          Sign in
        </Link>
      </p>
    </Card>
  )
}
