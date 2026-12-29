import { packFields } from '@/lib/units'
import { notFound, redirect } from 'next/navigation'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { updateChallanAction } from '../../actions'
import { ChallanForm } from '@/components/challan-form'
import { PageHeader } from '@/components/ui'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Edit delivery challan — Accountant' }

export default async function EditChallanPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params
  const { business } = await requireBusiness()
  const [challan, customers, items] = await Promise.all([
    prisma.deliveryChallan.findFirst({ where: { id, businessId: business.id }, include: { lines: { orderBy: { id: 'asc' } } } }),
    prisma.party.findMany({ where: { businessId: business.id, type: { in: ['CUSTOMER', 'BOTH'] } }, orderBy: { name: 'asc' } }),
    prisma.item.findMany({ where: { businessId: business.id }, orderBy: { name: 'asc' } }),
  ])
  if (!challan) notFound()
  if (challan.status !== 'OPEN') redirect(`/delivery-challans/${id}`)
  const date = challan.date.toISOString().slice(0, 10)
  return (
    <div className="grid gap-6">
      <PageHeader title={`Edit delivery challan ${challan.number}`} />
      <ChallanForm
        action={updateChallanAction.bind(null, id)}
        parties={customers.map((p) => ({ id: p.id, name: p.name, stateCode: p.stateCode }))}
        items={items.map((i) => ({ id: i.id, name: i.name, hsnCode: i.hsnCode ?? '', unit: i.unit, ...packFields(i), stockQty: String(i.stockQty) }))}
        today={date}
        defaultValues={{
          partyId: challan.partyId,
          date,
          vehicleNo: challan.vehicleNo ?? '',
          transport: challan.transport ?? '',
          notes: challan.notes ?? '',
          lines: challan.lines.map((l) => ({ itemId: l.itemId ?? '', description: l.description, hsnCode: l.hsnCode ?? '', qty: String(l.qty), unit: l.unit })),
        }}
      />
    </div>
  )
}
