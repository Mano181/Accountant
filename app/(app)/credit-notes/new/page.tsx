import { packFields } from '@/lib/units'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { createCreditNoteAction } from '../actions'
import { DocumentLinesForm } from '@/components/document-lines-form'
import { PageHeader, EmptyState, LinkButton } from '@/components/ui'
import type { Metadata } from 'next'
import { todayISTString } from '@/lib/dates'

export const metadata: Metadata = { title: 'New credit note — Accountant' }

export default async function NewCreditNotePage() {
  const { business } = await requireBusiness()

  const customers = await prisma.party.findMany({
    where: { businessId: business.id, type: { in: ['CUSTOMER', 'BOTH'] } },
    orderBy: { name: 'asc' },
  })

  const items = await prisma.item.findMany({
    where: { businessId: business.id },
    orderBy: { name: 'asc' },
  })

  const today = todayISTString()

  if (customers.length === 0) {
    return (
      <div className="grid gap-6">
        <PageHeader title="New credit note" />
        <EmptyState
          title="Add a customer first"
          description="A credit note needs a customer. Add one and come back."
          action={<LinkButton href="/parties/new" variant="secondary">Add a customer</LinkButton>}
        />
      </div>
    )
  }

  return (
    <div className="grid gap-6">
      <PageHeader title="New credit note" />
      <DocumentLinesForm
        kind="credit-note"
        action={createCreditNoteAction}
        parties={customers.map((p) => ({ id: p.id, name: p.name, stateCode: p.stateCode }))}
        items={items.map((i) => ({
          id: i.id,
          name: i.name,
          hsnCode: i.hsnCode ?? '',
          unit: i.unit, ...packFields(i),
          salePrice: String(i.salePrice),
          gstRatePct: String(i.gstRatePct),
        }))}
        businessStateCode={business.stateCode}
        today={today}
      />
    </div>
  )
}
