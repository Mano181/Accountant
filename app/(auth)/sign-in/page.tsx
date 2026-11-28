import { redirect } from 'next/navigation'
import { currentUserId, googleEnabled } from '@/lib/auth'
import { registrationOpen } from '@/lib/registration'
import { SignInForm } from './sign-in-form'
import type { Metadata } from 'next'

// Depends on the database (is sign-up still open?), so never pre-render at build time
export const dynamic = 'force-dynamic'

export const metadata: Metadata = { title: 'Sign in — Accountant' }

export default async function SignInPage() {
  // currentUserId() ignores a stale token whose user no longer exists, so it can't loop back here
  if (await currentUserId()) redirect('/dashboard')

  const registrationEnabled = await registrationOpen()
  return <SignInForm googleEnabled={googleEnabled} registrationEnabled={registrationEnabled} />
}
