'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { prisma } from '@/lib/db'
import { accountForMode } from '@/lib/accounts'
import { type ActionState, actionError, fieldErrorsFrom } from '@/lib/action-result'
import { audit } from '@/lib/audit'
import { editPaymentTx, type PaymentKind } from '@/lib/edit-payment'
import { money } from '@/lib/gst'
import { PAYMENT_MODE_LABEL } from '@/lib/invoice-display'
import { postSources } from '@/lib/ledger'
import { paymentListWhere } from '@/lib/payment-filters'
import { periodLockError } from '@/lib/period'
import { requireOwnerBusiness } from '@/lib/roles'
import { editPaymentSchema } from '@/lib/schemas/payment'

const LIST: Record<PaymentKind, string> = { in: '/payments', out: '/payment-outs' }

function revalidateMoney() {
  for (const p of ['/payments', '/payment-outs', '/receivables', '/payables', '/invoices', '/purchases', '/accounts', '/cheques']) revalidatePath(p)
}

/** Correct a recorded payment: its date, amount, mode, account or reference. */
export async function updatePaymentAction(kind: PaymentKind, id: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const { business, userId } = await requireOwnerBusiness()
  const parsed = editPaymentSchema.safeParse(Object.fromEntries(formData))
  if (!parsed.success) return actionError('Please correct the highlighted fields.', fieldErrorsFrom(parsed.error))
  const d = parsed.data

  const where = { id, businessId: business.id }
  const was = kind === 'in'
    ? await prisma.payment.findFirst({ where: { ...where, writeOff: false }, include: { party: { select: { name: true } } } })
    : await prisma.purchasePayment.findFirst({ where, include: { party: { select: { name: true } } } })
  if (!was) return actionError('That payment no longer exists.')
  const lock = periodLockError(business, was.date, d.date)
  if (lock) return actionError(lock)

  const describe = (p: { amount: { toString(): string } | number; mode: keyof typeof PAYMENT_MODE_LABEL; date: Date }) =>
    `₹${money(p.amount.toString()).toFixed(2)} ${PAYMENT_MODE_LABEL[p.mode]} on ${p.date.toLocaleDateString('en-IN', { timeZone: 'UTC' })}`
  await prisma.$transaction(async (tx) => {
    await editPaymentTx(tx, business.id, kind, id, d)
    await audit({
      businessId: business.id,
      userId,
      action: kind === 'in' ? 'payment.update' : 'payment.out.update',
      entity: kind === 'in' ? 'Payment' : 'PurchasePayment',
      entityId: id,
      summary: `Changed payment ${kind === 'in' ? 'from' : 'to'} ${was.party?.name ?? 'a walk-in customer'}: ${describe(was)} → ${describe(d)}`,
    }, tx)
  })

  revalidateMoney()
  // Back to the bill it was opened from, else the list
  const back = String(formData.get('returnTo') ?? '')
  redirect(`${/^\/(invoices|purchases)\/[a-z0-9]+$/.test(back) ? back : LIST[kind]}?success=payment-updated`)
}

const MOVE_TO = ['CASH', 'UPI', 'BANK'] as const

/**
 * Put many payments in another mode and account at once: the ticked ones, or with `all` every one
 * matching the list's filters. Cheques (they have their own page), written-off debts and payments in
 * a locked period are left as they are.
 */
export async function movePaymentsAction(kind: PaymentKind, formData: FormData) {
  const { business, userId } = await requireOwnerBusiness()
  const field = (key: string) => String(formData.get(key) ?? '').trim()
  const filters = { q: field('q'), from: field('from'), to: field('to'), mode: field('mode') }
  const back = new URLSearchParams(Object.entries(filters).filter(([, v]) => v))
  const go = (params: Record<string, string>): never => {
    for (const [k, v] of Object.entries(params)) back.set(k, v)
    redirect(`${LIST[kind]}?${back}`)
  }

  const toMode = MOVE_TO.find((m) => m === field('toMode'))
  if (!toMode) return go({ error: 'pick-mode' })
  const all = formData.get('all') === 'on'
  const ids = formData.getAll('ids').map(String)
  if (!all && ids.length === 0) go({ error: 'nothing-selected' })

  const chosen = all ? paymentListWhere(business.id, filters) : { businessId: business.id, id: { in: ids } }
  const movable = {
    mode: { not: 'CHEQUE' as const },
    ...(business.lockedThrough ? { date: { gt: business.lockedThrough } } : {}),
  }

  const { moved, skipped } = await prisma.$transaction(async (tx) => {
    const accountId = await accountForMode(tx, business.id, toMode, field('toAccountId'))
    const data = { mode: toMode, accountId }
    const select = { id: true, amount: true } as const
    const [total, rows] = kind === 'in'
      ? [await tx.payment.count({ where: chosen }), await tx.payment.findMany({ where: { AND: [chosen, movable, { writeOff: false }] }, select })]
      : [await tx.purchasePayment.count({ where: chosen }), await tx.purchasePayment.findMany({ where: { AND: [chosen, movable] }, select })]
    const where = { businessId: business.id, id: { in: rows.map((r) => r.id) } }
    if (kind === 'in') await tx.payment.updateMany({ where, data })
    else await tx.purchasePayment.updateMany({ where, data })
    await postSources(tx, business.id, kind === 'in' ? 'PAYMENT' : 'PURCHASE_PAYMENT', rows.map((r) => r.id))
    if (rows.length > 0) {
      const sum = rows.reduce((s, r) => s.plus(money(r.amount)), money(0))
      await audit({
        businessId: business.id,
        userId,
        action: kind === 'in' ? 'payment.move' : 'payment.out.move',
        entity: kind === 'in' ? 'Payment' : 'PurchasePayment',
        summary: `Moved ${rows.length} ${kind === 'in' ? 'customer' : 'supplier'} payment${rows.length === 1 ? '' : 's'} (₹${sum.toFixed(2)}) to ${PAYMENT_MODE_LABEL[toMode]}`,
      }, tx)
    }
    return { moved: rows.length, skipped: total - rows.length }
  }, { timeout: 120_000, maxWait: 10_000 })

  revalidateMoney()
  go({ ...(moved > 0 ? { success: 'payments-moved' } : {}), ...(skipped > 0 ? { warning: 'payments-skipped' } : {}) })
}
