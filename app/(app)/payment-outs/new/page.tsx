import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { accountOptions } from '@/lib/accounts'
import { createPurchasePaymentAction } from '../actions'
import { StandalonePaymentForm } from '@/components/standalone-payment-form'
import { PageHeader, LinkButton } from '@/components/ui'
import type { Metadata } from 'next'
import { todayISTString } from '@/lib/dates'

export const metadata: Metadata = { title: 'Record payment out — Accountant' }

export default async function NewPaymentOutPage() {
  const { business } = await requireBusiness()
  const accounts = await accountOptions(business.id)
  const today = todayISTString()

  const parties = await prisma.party.findMany({
    where: { businessId: business.id, type: { in: ['SUPPLIER', 'BOTH'] } },
    select: { id: true, name: true },
    orderBy: { name: 'asc' },
  })

  return (
    <div className="grid gap-6 max-w-lg">
      <PageHeader
        title="Record payment out"
        description="Record a payment made to a supplier."
        action={<LinkButton href="/payment-outs" variant="secondary">Back</LinkButton>}
      />
      <StandalonePaymentForm action={createPurchasePaymentAction} parties={parties} today={today} variant="payment-out" accounts={accounts} />
    </div>
  )
}
