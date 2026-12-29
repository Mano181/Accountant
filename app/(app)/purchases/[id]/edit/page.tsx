import { packFields } from '@/lib/units'
import { notFound } from 'next/navigation'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { updatePurchaseAction } from '../../actions'
import { PurchaseForm } from '@/components/purchase-form'
import { PageHeader } from '@/components/ui'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Edit purchase — Accountant' }

export default async function EditPurchasePage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params
  const { business, role } = await requireBusiness()

  const [purchase, suppliers, items] = await Promise.all([
    prisma.purchase.findFirst({
      where: { id, businessId: business.id },
      include: { lines: { orderBy: { id: 'asc' } } },
    }),
    prisma.party.findMany({
      where: { businessId: business.id, type: { in: ['SUPPLIER', 'BOTH'] } },
      orderBy: { name: 'asc' },
    }),
    prisma.item.findMany({
      where: { businessId: business.id },
      orderBy: { name: 'asc' },
    }),
  ])

  if (!purchase) notFound()

  const action = updatePurchaseAction.bind(null, id)

  return (
    <div className="grid gap-6">
      <PageHeader title={`Edit purchase ${purchase.billNo}`} />
      <PurchaseForm
        businessId={business.id}
        action={action}
        suppliers={suppliers.map((s) => ({ id: s.id, name: s.name, stateCode: s.stateCode }))}
        items={items.map((i) => ({
          id: i.id,
          name: i.name,
          barcode: i.barcode ?? '',
          hsnCode: i.hsnCode ?? '',
          unit: i.unit, ...packFields({ ...i, packPrice: null }),
          // Staff never see cost prices, so they start from a blank rate
          purchasePrice: role === 'STAFF' ? '' : String(i.purchasePrice ?? i.salePrice),
          gstRatePct: String(i.gstRatePct),
          stockQty: String(i.stockQty),
        }))}
        businessStateCode={business.stateCode}
        today={purchase.date.toISOString().slice(0, 10)}
        defaultValues={{
          partyId: purchase.partyId,
          billNo: purchase.billNo,
          date: purchase.date.toISOString().slice(0, 10),
          dueDate: purchase.dueDate ? purchase.dueDate.toISOString().slice(0, 10) : '',
          notes: purchase.notes ?? '',
          reverseCharge: purchase.reverseCharge,
          lines: purchase.lines.map((l) => ({
            itemId: l.itemId ?? '',
            description: l.description,
            hsnCode: l.hsnCode ?? '',
            qty: String(l.qty),
            unit: l.unit,
            rate: String(l.rate),
            gstRatePct: String(l.gstRatePct),
          })),
        }}
      />
    </div>
  )
}
