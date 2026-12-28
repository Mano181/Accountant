import { notFound } from 'next/navigation'
import { prisma } from '@/lib/db'
import { requireOwnerBusiness } from '@/lib/roles'
import { accountOptions } from '@/lib/accounts'
import { periodLockError } from '@/lib/period'
import { PaymentEditView } from '@/components/payment-edit-view'
import { updatePaymentAction } from '@/app/(app)/payments/edit-actions'
import { deletePurchasePaymentAction } from '../../actions'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Edit payment — Accountant' }

export default async function EditPaymentOutPage(props: { params: Promise<{ id: string }>; searchParams: Promise<{ purchase?: string }> }) {
  const { id } = await props.params
  const { purchase } = await props.searchParams
  const { business } = await requireOwnerBusiness()
  const [payment, accounts] = await Promise.all([
    prisma.purchasePayment.findFirst({
      where: { id, businessId: business.id },
      include: { party: { select: { name: true } }, allocations: { include: { purchase: { select: { billNo: true } } }, orderBy: { purchase: { date: 'asc' } } } },
    }),
    accountOptions(business.id),
  ])
  if (!payment) notFound()

  const locked = periodLockError(business, payment.date)
  // Opened from a bill: go back there afterwards
  const from = payment.allocations.find((a) => a.purchaseId === purchase)
  const returnTo = from ? `/purchases/${from.purchaseId}` : undefined
  return (
    <PaymentEditView
      paymentId={id}
      direction="out"
      partyName={payment.party.name}
      backHref={returnTo ?? '/payment-outs'}
      returnTo={returnTo}
      bills={payment.allocations.map((a) => ({ href: `/purchases/${a.purchaseId}`, number: a.purchase.billNo, amount: String(a.amount) }))}
      blocked={locked ?? undefined}
      deleteBlocked={Boolean(locked)}
      deleteAction={deletePurchasePaymentAction}
      action={updatePaymentAction.bind(null, 'out', id)}
      accounts={accounts}
      defaults={{ date: payment.date.toISOString().slice(0, 10), amount: String(payment.amount), mode: payment.mode, accountId: payment.accountId ?? '', reference: payment.reference ?? '' }}
    />
  )
}
