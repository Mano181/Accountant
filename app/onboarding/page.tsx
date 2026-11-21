import { redirect } from 'next/navigation'
import { currentUserId } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { OnboardingForm } from './onboarding-form'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Set up your business — Accountant' }

export default async function OnboardingPage() {
  const userId = await currentUserId()
  if (!userId) redirect('/sign-in')

  const membershipCount = await prisma.membership.count({ where: { userId } })

  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-2xl">
        <h1 className="mb-1 text-2xl font-semibold tracking-tight">
          {membershipCount > 0 ? 'Add another business' : 'Set up your business'}
        </h1>
        <p className="mb-8 text-muted">
          These details appear on your invoices. You can change them later in Settings.
        </p>
        <OnboardingForm />
      </div>
    </div>
  )
}
