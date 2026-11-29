import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { createPurchaseAction } from '@/app/(app)/purchases/actions'
import { PurchaseForm } from '@/components/purchase-form'
import { PageHeader, Card, EmptyState, LinkButton } from '@/components/ui'
import type { Metadata } from 'next'
import { todayISTString } from '@/lib/dates'

export const metadata: Metadata = { title: 'New purchase — Accountant' }

export default async function NewPurchasePage(props: { searchParams: Promise<{ from?: string }> }) {
  const { from } = await props.searchParams
  const { business, role } = await requireBusiness()

  // ?from=<purchase id> copies the lines and supplier; the supplier's bill number and dates start fresh
  const source = from
    ? await prisma.purchase.findFirst({ where: { id: from, businessId: business.id }, include: { lines: { orderBy: { id: 'asc' } } } })
    : null

  const suppliers = await prisma.party.findMany({
    where: { businessId: business.id, type: { in: ['SUPPLIER', 'BOTH'] } },
    select: { id: true, name: true, stateCode: true },
    orderBy: { name: 'asc' },
  })

  const items = await prisma.item.findMany({
    where: { businessId: business.id },
    select: { id: true, name: true, barcode: true, hsnCode: true, unit: true, purchasePrice: true, gstRatePct: true, stockQty: true },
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
          saveAndNew
          action={createPurchaseAction}
          suppliers={suppliers}
          items={items.map((i) => ({
            id: i.id,
            name: i.name,
            barcode: i.barcode ?? '',
            hsnCode: i.hsnCode ?? '',
            unit: i.unit,
            // Staff never see cost prices, so they start from a blank rate
            purchasePrice: role !== 'STAFF' && i.purchasePrice ? String(i.purchasePrice) : '',
            gstRatePct: String(i.gstRatePct),
            stockQty: String(i.stockQty),
          }))}
          businessStateCode={business.stateCode}
          today={today}
          defaultValues={source ? {
            partyId: source.partyId,
            billNo: '',
            date: today,
            dueDate: '',
            notes: source.notes ?? '',
            reverseCharge: source.reverseCharge,
            lines: source.lines.map((l) => ({
              itemId: l.itemId ?? '',
              description: l.description,
              hsnCode: l.hsnCode ?? '',
              qty: String(l.qty),
              unit: l.unit,
              // Staff never see cost prices
              rate: role === 'STAFF' ? '' : String(l.rate),
              gstRatePct: String(l.gstRatePct),
            })),
          } : undefined}
        />
      )}
    </div>
  )
}
