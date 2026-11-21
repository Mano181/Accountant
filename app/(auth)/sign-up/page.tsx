import { redirect } from 'next/navigation'
import { googleEnabled } from '@/lib/auth'
import { SignUpForm } from './sign-up-form'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Create account — Accountant' }

export default function SignUpPage() {
  if (process.env.REGISTRATION_ENABLED === 'false') redirect('/sign-in')
  return <SignUpForm googleEnabled={googleEnabled} />
}
