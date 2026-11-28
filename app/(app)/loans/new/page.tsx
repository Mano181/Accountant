import { requireBusiness } from '@/lib/tenant'
import { createLoanAction } from '../actions'
import { LoanForm } from '@/components/loan-form'
import { PageHeader } from '@/components/ui'
import type { Metadata } from 'next'
import { todayISTString } from '@/lib/dates'

export const metadata: Metadata = { title: 'New loan — Accountant' }

export default async function NewLoanPage() {
  await requireBusiness()
  const today = todayISTString()

  return (
    <div>
      <PageHeader title="New loan" description="Record a bank or personal loan to track repayments." />
      <LoanForm action={createLoanAction} today={today} />
    </div>
  )
}
