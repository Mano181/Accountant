import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { createPurchasePaymentAction } from '../actions'
import { StandalonePaymentForm } from '@/components/standalone-payment-form'
import { PageHeader, LinkButton } from '@/components/ui'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Record payment out — Accountant' }

export default async function NewPaymentOutPage() {
  const { business } = await requireBusiness()
  const today = new Date().toISOString().slice(0, 10)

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
      <StandalonePaymentForm action={createPurchasePaymentAction} parties={parties} today={today} variant="payment-out" />
    </div>
  )
}
