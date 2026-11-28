import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { createPurchaseAction } from '@/app/(app)/purchases/actions'
import { PurchaseForm } from '@/components/purchase-form'
import { PageHeader, Card, EmptyState, LinkButton } from '@/components/ui'
import type { Metadata } from 'next'
import { todayISTString } from '@/lib/dates'

export const metadata: Metadata = { title: 'New purchase — Accountant' }

export default async function NewPurchasePage() {
  const { business } = await requireBusiness()

  const suppliers = await prisma.party.findMany({
    where: { businessId: business.id, type: { in: ['SUPPLIER', 'BOTH'] } },
    select: { id: true, name: true, stateCode: true },
    orderBy: { name: 'asc' },
  })

  const items = await prisma.item.findMany({
    where: { businessId: business.id },
    select: { id: true, name: true, hsnCode: true, unit: true, purchasePrice: true, gstRatePct: true, stockQty: true },
    orderBy: { name: 'asc' },
  })

  const today = todayISTString()

  return (
    <div className="grid gap-6">
      <PageHeader
        title="New purchase"
        description="Record goods you bought from a supplier."
        action={<LinkButton href="/purchases" variant="secondary">Back</LinkButton>}
      />

      {suppliers.length === 0 ? (
        <Card className="p-6">
          <EmptyState
            title="Add a supplier first"
            description="A purchase needs a supplier. Add a party of type Supplier, then come back."
            action={<LinkButton href="/parties/new">Add a supplier</LinkButton>}
          />
        </Card>
      ) : (
        <PurchaseForm
          action={createPurchaseAction}
          suppliers={suppliers}
          items={items.map((i) => ({
            id: i.id,
            name: i.name,
            hsnCode: i.hsnCode ?? '',
            unit: i.unit,
            purchasePrice: i.purchasePrice ? String(i.purchasePrice) : '',
            gstRatePct: String(i.gstRatePct),
            stockQty: String(i.stockQty),
          }))}
          businessStateCode={business.stateCode}
          today={today}
        />
      )}
    </div>
  )
}
