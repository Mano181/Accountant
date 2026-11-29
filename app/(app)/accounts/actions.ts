'use server'

import { postSource } from '@/lib/ledger'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { requireOwnerBusiness } from '@/lib/roles'
import { audit } from '@/lib/audit'
import { periodLockError } from '@/lib/period'
import { type ActionState, actionError, fieldErrorsFrom } from '@/lib/action-result'
import { dateField, moneyField, requiredText, optionalText } from '@/lib/schemas/common'

const accountSchema = z.object({
  name: requiredText('Account name', 60),
  type: z.enum(['CASH', 'BANK']).default('BANK'),
  openingBalance: moneyField('Opening balance').default(0),
})

export async function createAccountAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { business, userId } = await requireOwnerBusiness()

  const parsed = accountSchema.safeParse(Object.fromEntries(formData))
  if (!parsed.success) {
    return actionError('Please correct the highlighted fields.', fieldErrorsFrom(parsed.error))
  }
  const d = parsed.data

  const clash = await prisma.moneyAccount.findUnique({
    where: { businessId_name: { businessId: business.id, name: d.name } },
  })
  if (clash) return actionError('You already have an account with that name.', { name: 'Choose a different name' })

  const account = await prisma.$transaction(async (tx) => {
    const created = await tx.moneyAccount.create({
      data: { businessId: business.id, name: d.name, type: d.type, openingBalance: String(d.openingBalance) },
    })
    await postSource(tx, business.id, 'MONEY_OPEN', created.id)
    return created
  })
  await audit({
    businessId: business.id,
    userId,
    action: 'account.create',
    entity: 'MoneyAccount',
    entityId: account.id,
    summary: `Added ${d.type === 'CASH' ? 'cash' : 'bank'} account ${d.name} (opening ₹${d.openingBalance})`,
  })

  revalidatePath('/accounts')
  return { status: 'success', message: `${d.name} added.` }
}

/** Set the balance an account started with. It feeds your starting capital, so it is owner-only and logged. */
export async function setOpeningBalanceAction(formData: FormData) {
  const { business, userId } = await requireOwnerBusiness()
  const id = String(formData.get('accountId'))

  const parsed = moneyField('Opening balance').safeParse(formData.get('openingBalance'))
  if (!parsed.success) redirect('/accounts?error=bad-amount')

  const account = await prisma.moneyAccount.findFirst({ where: { id, businessId: business.id } })
  if (!account) redirect('/accounts')

  await prisma.$transaction(async (tx) => {
    await tx.moneyAccount.update({ where: { id }, data: { openingBalance: String(parsed.data) } })
    await postSource(tx, business.id, 'MONEY_OPEN', id)
  })
  await audit({
    businessId: business.id,
    userId,
    action: 'account.opening',
    entity: 'MoneyAccount',
    entityId: id,
    summary: `Set the opening balance of ${account.name} to ₹${parsed.data} (was ₹${account.openingBalance})`,
  })
  revalidatePath('/accounts')
  redirect('/accounts?success=opening-saved')
}

const transferSchema = z.object({
  fromAccountId: z.string().min(1, 'Choose where the money comes from'),
  toAccountId: z.string().min(1, 'Choose where it goes'),
  amount: moneyField('Amount').pipe(z.number().gt(0, 'Amount must be greater than zero')),
  date: dateField('Date'),
  note: optionalText(200),
})

export async function transferMoneyAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { business, userId } = await requireOwnerBusiness()

  const parsed = transferSchema.safeParse(Object.fromEntries(formData))
  if (!parsed.success) {
    return actionError('Please correct the highlighted fields.', fieldErrorsFrom(parsed.error))
  }
  const d = parsed.data
  if (d.fromAccountId === d.toAccountId) {
    return actionError('Choose two different accounts.', { toAccountId: 'Must be a different account' })
  }
  const lock = periodLockError(business, d.date)
  if (lock) return actionError(lock)

  const accounts = await prisma.moneyAccount.findMany({
    where: { businessId: business.id, id: { in: [d.fromAccountId, d.toAccountId] } },
  })
  if (accounts.length !== 2) return actionError('One of those accounts no longer exists.')

  const transfer = await prisma.$transaction(async (tx) => {
    const created = await tx.accountTransfer.create({
      data: {
        businessId: business.id,
        date: d.date,
        fromAccountId: d.fromAccountId,
        toAccountId: d.toAccountId,
        amount: String(d.amount),
        note: d.note ?? null,
      },
    })
    await postSource(tx, business.id, 'TRANSFER', created.id)
    return created
  })
  const name = (id: string) => accounts.find((a) => a.id === id)?.name
  await audit({
    businessId: business.id,
    userId,
    action: 'account.transfer',
    entity: 'AccountTransfer',
    entityId: transfer.id,
    summary: `Moved ₹${d.amount} from ${name(d.fromAccountId)} to ${name(d.toAccountId)}`,
  })

  revalidatePath('/accounts')
  return { status: 'success', message: 'Money moved.' }
}
