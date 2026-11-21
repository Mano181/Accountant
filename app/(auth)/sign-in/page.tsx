import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { googleEnabled } from '@/lib/auth'
import { SignInForm } from './sign-in-form'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Sign in — Accountant' }

export default async function SignInPage() {
  const session = await auth()
  if (session?.user) redirect('/dashboard')

  const registrationEnabled = process.env.REGISTRATION_ENABLED !== 'false'
  return <SignInForm googleEnabled={googleEnabled} registrationEnabled={registrationEnabled} />
}
