import { notFound } from 'next/navigation'
import { requireOwnerBusiness } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { formatINR } from '@/lib/gst'
import { PAYMENT_MODE_LABEL } from '@/lib/invoice-display'
import { deleteExpenseAction } from '../actions'
import { PageHeader, Card, LinkButton } from '@/components/ui'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Expense — Accountant' }

export default async function ExpenseDetailPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params
  const { business } = await requireOwnerBusiness()

  const expense = await prisma.expense.findFirst({
    where: { id, businessId: business.id },
  })
  if (!expense) notFound()

  return (
    <div className="grid gap-6 max-w-2xl">
      <PageHeader
        title="Expense"
        action={
          <div className="flex gap-2">
            <LinkButton href="/expenses" variant="secondary">Back</LinkButton>
            <LinkButton href={`/expenses/${id}/edit`}>Edit</LinkButton>
          </div>
        }
      />

      <Card className="p-5">
        <dl className="grid grid-cols-2 gap-4 text-sm">
          <div>
            <dt className="text-muted mb-1">Date</dt>
            <dd>{expense.date.toLocaleDateString('en-IN')}</dd>
          </div>
          <div>
            <dt className="text-muted mb-1">Amount</dt>
            <dd className="font-semibold">₹{formatINR(expense.amount)}</dd>
          </div>
          <div>
            <dt className="text-muted mb-1">Category</dt>
            <dd>{expense.category}</dd>
          </div>
          <div>
            <dt className="text-muted mb-1">Paid by</dt>
            <dd>{PAYMENT_MODE_LABEL[expense.mode]}</dd>
          </div>
          {expense.note && (
            <div className="col-span-2">
              <dt className="text-muted mb-1">Note</dt>
              <dd className="whitespace-pre-line">{expense.note}</dd>
            </div>
          )}
        </dl>
      </Card>

      <Card className="p-4">
        <h3 className="mb-1 text-sm font-semibold">Delete this expense</h3>
        <p className="mb-3 text-xs text-muted">This action cannot be undone.</p>
        <ConfirmDeleteButton
          action={deleteExpenseAction}
          hiddenFields={{ expenseId: id }}
          triggerLabel="Delete expense"
          title="Delete this expense?"
          description="Permanently removes the expense record. This cannot be undone."
          confirmLabel="Delete expense"
          cancelLabel="Keep expense"
        />
      </Card>
    </div>
  )
}
