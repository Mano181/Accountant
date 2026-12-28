import { notFound } from 'next/navigation'
import { prisma } from '@/lib/db'
import { requireOwnerBusiness } from '@/lib/roles'
import { accountOptions } from '@/lib/accounts'
import { periodLockError } from '@/lib/period'
import { PaymentEditView } from '@/components/payment-edit-view'
import { updatePaymentAction } from '../../edit-actions'
import { deletePaymentAction } from '../../actions'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Edit payment — Accountant' }

export default async function EditPaymentPage(props: { params: Promise<{ id: string }>; searchParams: Promise<{ invoice?: string }> }) {
  const { id } = await props.params
  const { invoice } = await props.searchParams
  const { business } = await requireOwnerBusiness()
  const [payment, accounts] = await Promise.all([
    prisma.payment.findFirst({
      where: { id, businessId: business.id },
      include: { party: { select: { name: true } }, allocations: { include: { invoice: { select: { number: true } } }, orderBy: { invoice: { date: 'asc' } } } },
    }),
    accountOptions(business.id),
  ])
  if (!payment) notFound()

  const locked = periodLockError(business, payment.date)
  // Opened from an invoice: go back there afterwards
  const from = payment.allocations.find((a) => a.invoiceId === invoice)
  const returnTo = from ? `/invoices/${from.invoiceId}` : undefined
  return (
    <PaymentEditView
      paymentId={id}
      direction="in"
      partyName={payment.party?.name ?? 'a walk-in customer'}
      backHref={returnTo ?? '/payments'}
      returnTo={returnTo}
      bills={payment.allocations.map((a) => ({ href: `/invoices/${a.invoiceId}`, number: a.invoice.number, amount: String(a.amount) }))}
      blocked={locked ?? (payment.writeOff ? 'This is a bad debt written off, not money received. To change it, delete it and write it off again.' : undefined)}
      deleteBlocked={Boolean(locked)}
      deleteAction={deletePaymentAction}
      action={updatePaymentAction.bind(null, 'in', id)}
      accounts={accounts}
      defaults={{ date: payment.date.toISOString().slice(0, 10), amount: String(payment.amount), mode: payment.mode, accountId: payment.accountId ?? '', reference: payment.reference ?? '' }}
    />
  )
}
