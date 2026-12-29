import { packFields } from '@/lib/units'
import { notFound } from 'next/navigation'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { updateEstimateAction } from '../../actions'
import { DocumentLinesForm } from '@/components/document-lines-form'
import { PageHeader } from '@/components/ui'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Edit estimate — Accountant' }

export default async function EditEstimatePage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params
  const { business } = await requireBusiness()

  const [estimate, customers, items] = await Promise.all([
    prisma.estimate.findFirst({
      where: { id, businessId: business.id },
      include: { party: true, lines: { orderBy: { id: 'asc' } } },
    }),
    prisma.party.findMany({
      where: { businessId: business.id, type: { in: ['CUSTOMER', 'BOTH'] } },
      orderBy: { name: 'asc' },
    }),
    prisma.item.findMany({
      where: { businessId: business.id },
      orderBy: { name: 'asc' },
    }),
  ])

  if (!estimate) notFound()

  const action = updateEstimateAction.bind(null, id)

  return (
    <div className="grid gap-6">
      <PageHeader title={`Edit ${estimate.kind === 'PROFORMA' ? 'proforma invoice' : 'estimate'} ${estimate.number}`} />
      <DocumentLinesForm
        kind={estimate.kind === 'PROFORMA' ? 'proforma' : 'estimate'}
        action={action}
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
        today={estimate.date.toISOString().slice(0, 10)}
        defaultValues={{
          partyId: estimate.partyId,
          placeOfSupplyState: estimate.party.stateCode ?? '',
          date: estimate.date.toISOString().slice(0, 10),
          validUntil: estimate.validUntil ? estimate.validUntil.toISOString().slice(0, 10) : '',
          isGst: estimate.isGst,
          notes: estimate.notes ?? '',
          lines: estimate.lines.map((l) => ({
            itemId: l.itemId ?? '',
            description: l.description,
            hsnCode: l.hsnCode ?? '',
            qty: String(l.qty),
            unit: l.unit,
            rate: String(l.rate),
            discountPct: String(l.discountPct),
            gstRatePct: String(l.gstRatePct),
          })),
        }}
      />
    </div>
  )
}
