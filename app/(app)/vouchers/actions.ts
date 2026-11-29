'use server'

import Decimal from 'decimal.js'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireOwnerBusiness } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { audit } from '@/lib/audit'
import { accountForMode } from '@/lib/accounts'
import { periodLockError } from '@/lib/period'
import { describeAccount, JOURNAL_BLOCKED, postSource, removeSource } from '@/lib/ledger'
import { moneyVoucherSchema, journalSchema } from '@/lib/schemas/voucher'
import { type ActionState, actionError, fieldErrorsFrom } from '@/lib/action-result'

const KIND_LABEL = { CAPITAL_IN: 'Capital introduced', DRAWINGS: 'Drawings', OTHER_INCOME: 'Other income' } as const

/** Capital the owner puts in, money the owner takes out, or income that is not a sale. */
export async function createMoneyVoucherAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { business, userId } = await requireOwnerBusiness()

  const parsed = moneyVoucherSchema.safeParse(Object.fromEntries(formData))
  if (!parsed.success) return actionError('Please correct the highlighted fields.', fieldErrorsFrom(parsed.error))
  const d = parsed.data

  const lock = periodLockError(business, d.date)
  if (lock) return actionError(lock)

  const accountId = await accountForMode(prisma, business.id, 'CASH', d.accountId || null)
  const id = await prisma.$transaction(async (tx) => {
    const v = await tx.voucher.create({
      data: {
        businessId: business.id,
        kind: d.kind,
        date: d.date,
        amount: String(d.amount),
        accountId,
        category: d.kind === 'OTHER_INCOME' ? d.category ?? null : null,
        narration: d.narration ?? null,
      },
    })
    await postSource(tx, business.id, 'VOUCHER', v.id)
    return v.id
  })

  await audit({
    businessId: business.id,
    userId,
    action: 'voucher.create',
    entity: 'Voucher',
    entityId: id,
    summary: `${KIND_LABEL[d.kind]} of ₹${d.amount.toFixed(2)}${d.category ? ` (${d.category})` : ''}`,
  })
  revalidatePath('/vouchers')
  revalidatePath('/accounts')
  redirect(`/vouchers?success=voucher-saved`)
}

/** A manual entry between any accounts (except the ones that must agree with stock, cheques and GST records). */
export async function createJournalAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { business, userId } = await requireOwnerBusiness()

  let rawLines: unknown
  try {
    rawLines = JSON.parse(String(formData.get('lines') ?? '[]'))
  } catch {
    return actionError('The lines could not be read. Reload the page and try again.')
  }
  const parsed = journalSchema.safeParse({ date: formData.get('date'), narration: formData.get('narration'), lines: rawLines })
  if (!parsed.success) return actionError('Please correct the highlighted fields.', fieldErrorsFrom(parsed.error))
  const d = parsed.data

  const lock = periodLockError(business, d.date)
  if (lock) return actionError(lock)

  let debit = new Decimal(0), credit = new Decimal(0)
  for (const [i, l] of d.lines.entries()) {
    const row = `Line ${i + 1}`
    if ((l.debit > 0) === (l.credit > 0)) return actionError(`${row}: enter either a debit or a credit, not both or neither.`)
    if (JOURNAL_BLOCKED.includes(l.ledgerKey)) return actionError(`${row}: that account follows your invoices, bills, stock, cheque or loan records and cannot be changed by hand.`)
    const acct = await describeAccount(prisma, business.id, l.ledgerKey)
    if (!acct) return actionError(`${row}: choose an account from the list.`)
    debit = debit.plus(l.debit)
    credit = credit.plus(l.credit)
  }
  if (!debit.equals(credit)) {
    return actionError(`Debits (₹${debit.toFixed(2)}) must equal credits (₹${credit.toFixed(2)}).`)
  }
  if (debit.isZero()) return actionError('Enter an amount.')

  const id = await prisma.$transaction(async (tx) => {
    const v = await tx.voucher.create({
      data: {
        businessId: business.id,
        kind: 'JOURNAL',
        date: d.date,
        narration: d.narration,
        lines: {
          create: d.lines.map((l) => ({
            ledgerKey: l.ledgerKey,
            debit: String(l.debit),
            credit: String(l.credit),
          })),
        },
      },
    })
    await postSource(tx, business.id, 'VOUCHER', v.id)
    return v.id
  })

  await audit({
    businessId: business.id,
    userId,
    action: 'voucher.create',
    entity: 'Voucher',
    entityId: id,
    summary: `Journal entry of ₹${debit.toFixed(2)}: ${d.narration}`,
  })
  revalidatePath('/vouchers')
  redirect('/vouchers?success=voucher-saved')
}

export async function deleteVoucherAction(formData: FormData) {
  const { business, userId } = await requireOwnerBusiness()
  const id = String(formData.get('voucherId'))

  const v = await prisma.voucher.findFirst({ where: { id, businessId: business.id } })
  if (!v) redirect('/vouchers')
  if (periodLockError(business, v.date)) redirect('/vouchers?error=period-locked')

  await prisma.$transaction(async (tx) => {
    await tx.voucher.delete({ where: { id } })
    await removeSource(tx, business.id, 'VOUCHER', id)
  })
  await audit({
    businessId: business.id,
    userId,
    action: 'voucher.delete',
    entity: 'Voucher',
    entityId: id,
    summary: `Deleted a ${v.kind.toLowerCase().replace('_', ' ')} voucher${v.narration ? `: ${v.narration}` : ''}`,
  })
  revalidatePath('/vouchers')
  redirect('/vouchers?success=voucher-deleted')
}
