import { packFields } from '@/lib/units'
import { notFound, redirect } from 'next/navigation'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { DocumentLinesForm } from '@/components/document-lines-form'
import { PageHeader } from '@/components/ui'
import { updatePurchaseOrderAction } from '../../actions'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Edit purchase order — Accountant' }

export default async function EditPurchaseOrderPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params
  const { business, role } = await requireBusiness()

  const [order, suppliers, items] = await Promise.all([
    prisma.purchaseOrder.findFirst({ where: { id, businessId: business.id }, include: { lines: { orderBy: { id: 'asc' } }, party: { select: { stateCode: true } } } }),
    prisma.party.findMany({ where: { businessId: business.id, type: { in: ['SUPPLIER', 'BOTH'] } }, orderBy: { name: 'asc' } }),
    prisma.item.findMany({ where: { businessId: business.id }, orderBy: { name: 'asc' } }),
  ])
  if (!order) notFound()
  if (order.status === 'CLOSED' || order.status === 'CANCELLED') redirect(`/purchase-orders/${id}`)

  return (
    <div className="grid gap-6">
      <PageHeader title={`Edit order ${order.number}`} description="Changing quantities updates what is still pending." />
      <DocumentLinesForm
        kind="purchase-order"
        action={updatePurchaseOrderAction.bind(null, id)}
        parties={suppliers.map((p) => ({ id: p.id, name: p.name, stateCode: p.stateCode }))}
        items={items.map((i) => ({ id: i.id, name: i.name, hsnCode: i.hsnCode ?? '', unit: i.unit, ...packFields({ ...i, packPrice: null }), salePrice: role !== 'STAFF' && i.purchasePrice ? String(i.purchasePrice) : '', gstRatePct: String(i.gstRatePct) }))}
        businessStateCode={business.stateCode}
        today={order.date.toISOString().slice(0, 10)}
        defaultValues={{
          partyId: order.partyId,
          placeOfSupplyState: order.party.stateCode ?? business.stateCode,
          date: order.date.toISOString().slice(0, 10),
          expectedDate: order.expectedDate ? order.expectedDate.toISOString().slice(0, 10) : '',
          isGst: true,
          notes: order.notes ?? '',
          lines: order.lines.map((l) => ({
            itemId: l.itemId ?? '',
            description: l.description,
            hsnCode: l.hsnCode ?? '',
            qty: String(l.qty),
            unit: l.unit,
            rate: role === 'STAFF' ? '' : String(l.rate),
            discountPct: '0',
            gstRatePct: String(l.gstRatePct),
          })),
        }}
      />
    </div>
  )
}
