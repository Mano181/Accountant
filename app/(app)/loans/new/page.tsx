import { requireOwnerBusiness } from '@/lib/roles'
import { createLoanAction } from '../actions'
import { LoanForm } from '@/components/loan-form'
import { PageHeader } from '@/components/ui'
import type { Metadata } from 'next'
import { todayISTString } from '@/lib/dates'

export const metadata: Metadata = { title: 'New loan — Accountant' }

export default async function NewLoanPage() {
  await requireOwnerBusiness()
  const today = todayISTString()

  return (
    <div className="grid gap-6">
      <PageHeader title="New loan" description="Record a bank or personal loan to track repayments." />
      <LoanForm action={createLoanAction} today={today} />
    </div>
  )
}
