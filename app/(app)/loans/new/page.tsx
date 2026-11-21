import { requireBusiness } from '@/lib/tenant'
import { createLoanAction } from '../actions'
import { LoanForm } from '@/components/loan-form'
import { PageHeader } from '@/components/ui'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'New loan — Accountant' }

export default async function NewLoanPage() {
  await requireBusiness()
  const today = new Date().toISOString().slice(0, 10)

  return (
    <div>
      <PageHeader title="New loan" description="Record a bank or personal loan to track repayments." />
      <LoanForm action={createLoanAction} today={today} />
    </div>
  )
}
