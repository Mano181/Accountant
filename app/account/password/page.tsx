import { redirect } from 'next/navigation'
import { currentUser } from '@/lib/auth'
import { PasswordForm } from './password-form'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Change password — Accountant' }

export default async function ChangePasswordPage() {
  const user = await currentUser()
  if (!user) redirect('/sign-in')

  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-md">
        <h1 className="mb-1 text-2xl font-semibold tracking-tight">Change password</h1>
        <p className="mb-8 text-muted">
          {user.mustChangePassword
            ? 'You are using a temporary password. Choose your own to continue.'
            : 'Choose a new password for your account.'}
        </p>
        <PasswordForm />
      </div>
    </div>
  )
}
