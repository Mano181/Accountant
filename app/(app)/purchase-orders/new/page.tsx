import { packFields } from '@/lib/units'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { todayISTString } from '@/lib/dates'
import { DocumentLinesForm } from '@/components/document-lines-form'
import { PageHeader, EmptyState, LinkButton } from '@/components/ui'
import { createPurchaseOrderAction } from '../actions'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'New purchase order — Accountant' }

export default async function NewPurchaseOrderPage() {
  const { business, role } = await requireBusiness()
  const [suppliers, items] = await Promise.all([
    prisma.party.findMany({ where: { businessId: business.id, type: { in: ['SUPPLIER', 'BOTH'] } }, orderBy: { name: 'asc' } }),
    prisma.item.findMany({ where: { businessId: business.id }, orderBy: { name: 'asc' } }),
  ])

  if (suppliers.length === 0) {
    return (
      <div className="grid gap-6">
        <PageHeader title="New purchase order" />
        <EmptyState
          title="Add a supplier first"
          description="An order needs a supplier. Add a party of type Supplier and come back."
          action={<LinkButton href="/parties/new" variant="secondary">Add a supplier</LinkButton>}
        />
      </div>
    )
  }

  return (
    <div className="grid gap-6">
      <PageHeader title="New purchase order" description="What you are ordering from a supplier. Nothing is added to stock or the books until their bill is recorded." />
      <DocumentLinesForm
        kind="purchase-order"
        action={createPurchaseOrderAction}
        parties={suppliers.map((p) => ({ id: p.id, name: p.name, stateCode: p.stateCode }))}
        items={items.map((i) => ({ id: i.id, name: i.name, hsnCode: i.hsnCode ?? '', unit: i.unit, ...packFields({ ...i, packPrice: null }), salePrice: role !== 'STAFF' && i.purchasePrice ? String(i.purchasePrice) : '', gstRatePct: String(i.gstRatePct) }))}
        businessStateCode={business.stateCode}
        today={todayISTString()}
      />
    </div>
  )
}
