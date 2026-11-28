import { requireOwnerBusiness } from '@/lib/roles'
import { ExpenseForm } from '@/components/expense-form'
import { createExpenseAction } from '../actions'
import { PageHeader, Card, LinkButton } from '@/components/ui'
import type { Metadata } from 'next'
import { todayISTString } from '@/lib/dates'

export const metadata: Metadata = { title: 'Add expense — Accountant' }

export default async function NewExpensePage() {
  await requireOwnerBusiness()
  const today = todayISTString()

  return (
    <div className="grid gap-6 max-w-2xl">
      <PageHeader
        title="Add expense"
        description="Record rent, salaries, bills and other spending."
        action={<LinkButton href="/expenses" variant="secondary">Back</LinkButton>}
      />
      <Card className="p-5">
        <ExpenseForm today={today} action={createExpenseAction} />
      </Card>
    </div>
  )
}
