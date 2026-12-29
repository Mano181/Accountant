import { packFields } from '@/lib/units'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { createDebitNoteAction } from '../actions'
import { DocumentLinesForm } from '@/components/document-lines-form'
import { PageHeader, EmptyState, LinkButton } from '@/components/ui'
import type { Metadata } from 'next'
import { todayISTString } from '@/lib/dates'

export const metadata: Metadata = { title: 'New debit note — Accountant' }

export default async function NewDebitNotePage() {
  const { business } = await requireBusiness()

  const suppliers = await prisma.party.findMany({
    where: { businessId: business.id, type: { in: ['SUPPLIER', 'BOTH'] } },
    orderBy: { name: 'asc' },
  })

  const items = await prisma.item.findMany({
    where: { businessId: business.id },
    orderBy: { name: 'asc' },
  })

  const today = todayISTString()

  if (suppliers.length === 0) {
    return (
      <div className="grid gap-6">
        <PageHeader title="New debit note" />
        <EmptyState
          title="Add a supplier first"
          description="A debit note needs a supplier. Add one and come back."
          action={<LinkButton href="/parties/new" variant="secondary">Add a supplier</LinkButton>}
        />
      </div>
    )
  }

  return (
    <div className="grid gap-6">
      <PageHeader title="New debit note" />
      <DocumentLinesForm
        kind="debit-note"
        action={createDebitNoteAction}
        parties={suppliers.map((p) => ({ id: p.id, name: p.name, stateCode: p.stateCode }))}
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
