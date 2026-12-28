'use server'

import { postSource, removeSource } from '@/lib/ledger'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireOwnerBusiness } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { accountForMode } from '@/lib/accounts'
import { periodLockError } from '@/lib/period'
import { expenseSchema } from '@/lib/schemas/expense'
import { type ActionState, actionError, fieldErrorsFrom } from '@/lib/action-result'

export async function createExpenseAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business } = await requireOwnerBusiness()

  const raw = Object.fromEntries(formData)
  const parsed = expenseSchema.safeParse(raw)
  if (!parsed.success) {
    return actionError(
      'Please correct the highlighted fields.',
      fieldErrorsFrom(parsed.error),
    )
  }

  const d = parsed.data
  const lock = periodLockError(business, d.date)
  if (lock) return actionError(lock)

  const accountId = await accountForMode(prisma, business.id, d.mode, formData.get('accountId') as string | null)
  await prisma.$transaction(async (tx) => {
    const expense = await tx.expense.create({
      data: {
        businessId: business.id,
        date: d.date,
        category: d.category,
        amount: d.amount.toFixed(2),
        mode: d.mode,
        accountId,
        gstAmt: String(d.gstAmt ?? 0),
        isInterState: d.isInterState,
        note: d.note ?? null,
      },
    })
    await postSource(tx, business.id, 'EXPENSE', expense.id)
  })

  revalidatePath('/expenses')
  revalidatePath('/dashboard')
  redirect(formData.get('saveAndNew') === '1' ? '/expenses/new?success=expense-saved' : '/expenses?success=expense-saved')
}

export async function updateExpenseAction(
  expenseId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business } = await requireOwnerBusiness()

  const raw = Object.fromEntries(formData)
  const parsed = expenseSchema.safeParse(raw)
  if (!parsed.success) {
    return actionError(
      'Please correct the highlighted fields.',
      fieldErrorsFrom(parsed.error),
    )
  }

  const d = parsed.data

  const existing = await prisma.expense.findFirst({
    where: { id: expenseId, businessId: business.id },
  })
  if (!existing) return actionError('Expense not found.')
  const lock = periodLockError(business, existing.date, d.date)
  if (lock) return actionError(lock)

  const accountId = await accountForMode(prisma, business.id, d.mode, formData.get('accountId') as string | null)
  await prisma.$transaction(async (tx) => {
    await tx.expense.update({
      where: { id: expenseId },
      data: {
        date: d.date,
        category: d.category,
        amount: d.amount.toFixed(2),
        mode: d.mode,
        accountId,
        gstAmt: String(d.gstAmt ?? 0),
        isInterState: d.isInterState,
        note: d.note ?? null,
      },
    })
    await postSource(tx, business.id, 'EXPENSE', expenseId)
  })

  revalidatePath('/expenses')
  revalidatePath('/dashboard')
  redirect('/expenses?success=expense-saved')
}

export async function deleteExpenseAction(formData: FormData) {
  const { business } = await requireOwnerBusiness()
  const expenseId = formData.get('expenseId') as string

  const existing = await prisma.expense.findFirst({ where: { id: expenseId, businessId: business.id }, select: { date: true } })
  if (periodLockError(business, existing?.date)) redirect(`/expenses/${expenseId}?error=period-locked`)

  await prisma.$transaction(async (tx) => {
    await tx.expense.deleteMany({ where: { id: expenseId, businessId: business.id } })
    await removeSource(tx, business.id, 'EXPENSE', expenseId)
  })

  revalidatePath('/expenses')
  revalidatePath('/dashboard')
  redirect('/expenses?success=expense-deleted')
}
