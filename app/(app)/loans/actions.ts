'use server'

import { postSource, removeSource } from '@/lib/ledger'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireOwnerBusiness } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { accountForMode } from '@/lib/accounts'
import { periodLockError } from '@/lib/period'
import { loanSchema, loanPaymentSchema } from '@/lib/schemas/loan'
import { type ActionState, actionError, fieldErrorsFrom } from '@/lib/action-result'

export async function createLoanAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business } = await requireOwnerBusiness()

  const raw = Object.fromEntries(formData)
  const parsed = loanSchema.safeParse(raw)
  if (!parsed.success) {
    return actionError('Please correct the highlighted fields.', fieldErrorsFrom(parsed.error))
  }

  const d = parsed.data
  const lock = periodLockError(business, d.disbursalDate)
  if (lock) return actionError(lock)

  let loanId = ''

  await prisma.$transaction(async (tx) => {
    const biz = await tx.business.update({
      where: { id: business.id },
      data: { nextLoanNo: { increment: 1 } },
      select: { nextLoanNo: true, loanPrefix: true },
    })
    const loanNumber = `${biz.loanPrefix}${biz.nextLoanNo - 1}`

    const loan = await tx.loan.create({
      data: {
        businessId: business.id,
        accountId: await accountForMode(tx, business.id, 'BANK'),
        number: loanNumber,
        lenderName: d.lenderName,
        principalAmt: String(d.principalAmt),
        interestRate: String(d.interestRate),
        disbursalDate: d.disbursalDate,
        maturityDate: d.maturityDate ?? null,
        emiAmt: d.emiAmt != null ? String(d.emiAmt) : null,
        notes: d.notes ?? null,
      },
    })
    loanId = loan.id
    await postSource(tx, business.id, 'LOAN', loan.id)
  })

  revalidatePath('/loans')
  revalidatePath('/dashboard')
  redirect(`/loans/${loanId}`)
}

export async function recordLoanPaymentAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business } = await requireOwnerBusiness()

  const raw = Object.fromEntries(formData)
  const parsed = loanPaymentSchema.safeParse(raw)
  if (!parsed.success) {
    return actionError('Please correct the highlighted fields.', fieldErrorsFrom(parsed.error))
  }

  const d = parsed.data
  const lock = periodLockError(business, d.date)
  if (lock) return actionError(lock)

  const loan = await prisma.loan.findFirst({
    where: { id: d.loanId, businessId: business.id },
  })
  if (!loan) return actionError('That loan no longer exists.')
  if (loan.status === 'CLOSED') return actionError('This loan is already closed.')

  const accountId = await accountForMode(prisma, business.id, d.mode, formData.get('accountId') as string | null)
  await prisma.$transaction(async (tx) => {
    const payment = await tx.loanPayment.create({
      data: {
        loanId: d.loanId,
        date: d.date,
        amount: String(d.amount),
        type: d.type,
        mode: d.mode,
        accountId,
        note: d.note ?? null,
      },
    })
    await postSource(tx, business.id, 'LOAN_PAYMENT', payment.id)
  })

  revalidatePath(`/loans/${d.loanId}`)
  return { status: 'success', message: 'Payment recorded.' }
}

export async function closeLoanAction(formData: FormData) {
  const { business } = await requireOwnerBusiness()
  const loanId = formData.get('loanId') as string

  await prisma.loan.updateMany({
    where: { id: loanId, businessId: business.id },
    data: { status: 'CLOSED' },
  })

  revalidatePath(`/loans/${loanId}`)
  revalidatePath('/loans')
  revalidatePath('/dashboard')
  redirect(`/loans/${loanId}`)
}

export async function deleteLoanAction(formData: FormData) {
  const { business } = await requireOwnerBusiness()
  const loanId = formData.get('loanId') as string

  // The loan's payments are deleted with it, so none of them may be in a locked period either
  const loan = await prisma.loan.findFirst({
    where: { id: loanId, businessId: business.id },
    select: { disbursalDate: true, payments: { select: { date: true } } },
  })
  if (loan && periodLockError(business, loan.disbursalDate, ...loan.payments.map((p) => p.date))) {
    redirect(`/loans/${loanId}?error=period-locked`)
  }

  await prisma.$transaction(async (tx) => {
    const payments = await tx.loanPayment.findMany({ where: { loanId, loan: { businessId: business.id } }, select: { id: true } })
    await tx.loan.deleteMany({ where: { id: loanId, businessId: business.id } }) // payments go with it
    await removeSource(tx, business.id, 'LOAN', loanId)
    for (const p of payments) await removeSource(tx, business.id, 'LOAN_PAYMENT', p.id)
  })

  revalidatePath('/loans')
  revalidatePath('/dashboard')
  redirect('/loans')
}
