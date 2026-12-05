import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { accountOptions } from '@/lib/accounts'
import { createPaymentAction } from '../actions'
import { StandalonePaymentForm } from '@/components/standalone-payment-form'
import { PageHeader, LinkButton } from '@/components/ui'
import type { Metadata } from 'next'
import { todayISTString } from '@/lib/dates'

export const metadata: Metadata = { title: 'Record payment in — Accountant' }

export default async function NewPaymentPage(props: { searchParams: Promise<{ party?: string }> }) {
  const { party } = await props.searchParams
  const { business } = await requireBusiness()
  const accounts = await accountOptions(business.id)
  const today = todayISTString()

  const parties = await prisma.party.findMany({
    where: { businessId: business.id, type: { in: ['CUSTOMER', 'BOTH'] } },
    select: { id: true, name: true },
    orderBy: { name: 'asc' },
  })

  return (
    <div className="grid gap-6 max-w-lg">
      <PageHeader
        title="Record payment in"
        description="Record a payment received from a customer."
        action={<LinkButton href="/payments" variant="secondary">Back</LinkButton>}
      />
      <StandalonePaymentForm action={createPaymentAction} parties={parties} initialPartyId={parties.some((p) => p.id === party) ? party : undefined} today={today} accounts={accounts} />
    </div>
  )
}
