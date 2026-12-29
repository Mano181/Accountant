import { packFields } from '@/lib/units'
import { notFound, redirect } from 'next/navigation'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { DocumentLinesForm } from '@/components/document-lines-form'
import { PageHeader } from '@/components/ui'
import { updateSaleOrderAction } from '../../actions'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Edit sale order — Accountant' }

export default async function EditSaleOrderPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params
  const { business } = await requireBusiness()

  const [order, customers, items] = await Promise.all([
    prisma.saleOrder.findFirst({ where: { id, businessId: business.id }, include: { lines: { orderBy: { id: 'asc' } }, party: { select: { stateCode: true } } } }),
    prisma.party.findMany({ where: { businessId: business.id, type: { in: ['CUSTOMER', 'BOTH'] } }, orderBy: { name: 'asc' } }),
    prisma.item.findMany({ where: { businessId: business.id }, orderBy: { name: 'asc' } }),
  ])
  if (!order) notFound()
  if (order.status === 'CLOSED' || order.status === 'CANCELLED') redirect(`/sale-orders/${id}`)

  return (
    <div className="grid gap-6">
      <PageHeader title={`Edit order ${order.number}`} description="Changing quantities updates what is still pending." />
      <DocumentLinesForm
        kind="sale-order"
        action={updateSaleOrderAction.bind(null, id)}
        parties={customers.map((p) => ({ id: p.id, name: p.name, stateCode: p.stateCode }))}
        items={items.map((i) => ({ id: i.id, name: i.name, hsnCode: i.hsnCode ?? '', unit: i.unit, ...packFields(i), salePrice: String(i.salePrice), gstRatePct: String(i.gstRatePct) }))}
        businessStateCode={business.stateCode}
        today={order.date.toISOString().slice(0, 10)}
        defaultValues={{
          partyId: order.partyId,
          placeOfSupplyState: order.party.stateCode ?? business.stateCode,
          date: order.date.toISOString().slice(0, 10),
          expectedDate: order.expectedDate ? order.expectedDate.toISOString().slice(0, 10) : '',
          isGst: order.isGst,
          notes: order.notes ?? '',
          lines: order.lines.map((l) => ({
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
