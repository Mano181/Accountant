import { packFields } from '@/lib/units'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { createEstimateAction } from '../actions'
import { DocumentLinesForm } from '@/components/document-lines-form'
import { PageHeader, EmptyState, LinkButton } from '@/components/ui'
import type { Metadata } from 'next'
import { todayISTString } from '@/lib/dates'

export const metadata: Metadata = { title: 'New estimate — Accountant' }

const LABEL = { estimate: 'estimate', proforma: 'proforma invoice' } as const

export default async function NewEstimatePage(props: { searchParams: Promise<{ from?: string; kind?: string }> }) {
  const { from, kind: kindParam } = await props.searchParams
  const { business } = await requireBusiness()

  const kind = kindParam === 'proforma' ? 'proforma' : 'estimate'
  const noun = LABEL[kind]
  const source = from
    ? await prisma.estimate.findFirst({
        where: { id: from, businessId: business.id },
        include: { lines: { orderBy: { id: 'asc' } }, party: { select: { stateCode: true } } },
      })
    : null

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
        <PageHeader title={`New ${noun}`} />
        <EmptyState
          title="Add a customer first"
          description="A document needs a customer. Add one and come back."
          action={<LinkButton href="/parties/new" variant="secondary">Add a customer</LinkButton>}
        />
      </div>
    )
  }

  return (
    <div className="grid gap-6">
      <PageHeader title={`New ${noun}`} />
      <DocumentLinesForm
        kind={kind}
        splitSave
        action={createEstimateAction}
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
        defaultValues={source ? {
          partyId: source.partyId,
          placeOfSupplyState: source.party.stateCode ?? '',
          date: today,
          validUntil: '',
          isGst: source.isGst,
          notes: source.notes ?? '',
          lines: source.lines.map((l) => ({
            itemId: l.itemId ?? '',
            description: l.description,
            hsnCode: l.hsnCode ?? '',
            qty: String(l.qty),
            unit: l.unit,
            rate: String(l.rate),
            discountPct: String(l.discountPct),
            gstRatePct: String(l.gstRatePct),
          })),
        } : undefined}
      />
    </div>
  )
}
