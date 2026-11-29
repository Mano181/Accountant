import { notFound } from 'next/navigation'
import { requireOwnerBusiness } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { accountOptions } from '@/lib/accounts'
import { updateExpenseAction } from '../../actions'
import { ExpenseForm } from '@/components/expense-form'
import { PageHeader, Card, LinkButton } from '@/components/ui'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Edit expense — Accountant' }

export default async function EditExpensePage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params
  const { business } = await requireOwnerBusiness()
  const accounts = await accountOptions(business.id)

  const expense = await prisma.expense.findFirst({
    where: { id, businessId: business.id },
  })
  if (!expense) notFound()

  const action = updateExpenseAction.bind(null, id)

  return (
    <div className="grid gap-6 max-w-2xl">
      <PageHeader
        title="Edit expense"
        action={<LinkButton href={`/expenses/${id}`} variant="secondary">Back</LinkButton>}
      />
      <Card className="p-5">
        <ExpenseForm accounts={accounts}
          today={expense.date.toISOString().slice(0, 10)}
          action={action}
          defaultValues={{
            date: expense.date.toISOString().slice(0, 10),
            category: expense.category,
            amount: String(expense.amount),
            mode: expense.mode,
            gstAmt: String(expense.gstAmt),
            isInterState: expense.isInterState,
            note: expense.note ?? '',
          }}
        />
      </Card>
    </div>
  )
}
