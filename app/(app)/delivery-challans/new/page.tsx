import { packFields } from '@/lib/units'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { createChallanAction } from '../actions'
import { ChallanForm } from '@/components/challan-form'
import { PageHeader, EmptyState, LinkButton } from '@/components/ui'
import { todayISTString } from '@/lib/dates'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'New delivery challan — Accountant' }

export default async function NewChallanPage() {
  const { business } = await requireBusiness()
  const [customers, items] = await Promise.all([
    prisma.party.findMany({ where: { businessId: business.id, type: { in: ['CUSTOMER', 'BOTH'] } }, orderBy: { name: 'asc' } }),
    prisma.item.findMany({ where: { businessId: business.id }, orderBy: { name: 'asc' } }),
  ])
  if (customers.length === 0) {
    return (
      <div className="grid gap-6">
        <PageHeader title="New delivery challan" />
        <EmptyState title="Add a customer first" description="A challan needs a customer. Add one and come back." action={<LinkButton href="/parties/new" variant="secondary">Add a customer</LinkButton>} />
      </div>
    )
  }
  return (
    <div className="grid gap-6">
      <PageHeader title="New delivery challan" description="Goods sent to a customer before billing. Stock and books change only when you invoice it." />
      <ChallanForm
        action={createChallanAction}
        parties={customers.map((p) => ({ id: p.id, name: p.name, stateCode: p.stateCode }))}
        items={items.map((i) => ({ id: i.id, name: i.name, hsnCode: i.hsnCode ?? '', unit: i.unit, ...packFields(i), stockQty: String(i.stockQty) }))}
        today={todayISTString()}
      />
    </div>
  )
}
