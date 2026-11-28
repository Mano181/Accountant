import { redirect } from 'next/navigation'
import { googleEnabled } from '@/lib/auth'
import { registrationOpen } from '@/lib/registration'
import { SignUpForm } from './sign-up-form'
import type { Metadata } from 'next'

// Depends on the database (is sign-up still open?), so never pre-render at build time
export const dynamic = 'force-dynamic'

export const metadata: Metadata = { title: 'Create account — Accountant' }

export default async function SignUpPage() {
  if (!(await registrationOpen())) redirect('/sign-in')
  return <SignUpForm googleEnabled={googleEnabled} />
}
