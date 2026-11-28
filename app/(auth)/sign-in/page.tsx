import { redirect } from 'next/navigation'
import { currentUserId, googleEnabled } from '@/lib/auth'
import { SignInForm } from './sign-in-form'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Sign in — Accountant' }

export default async function SignInPage() {
  // currentUserId() ignores a stale token whose user no longer exists, so it can't loop back here
  if (await currentUserId()) redirect('/dashboard')

  const registrationEnabled = process.env.REGISTRATION_ENABLED !== 'false'
  return <SignInForm googleEnabled={googleEnabled} registrationEnabled={registrationEnabled} />
}
