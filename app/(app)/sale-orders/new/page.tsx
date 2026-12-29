import { packFields } from '@/lib/units'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { todayISTString } from '@/lib/dates'
import { DocumentLinesForm } from '@/components/document-lines-form'
import { PageHeader, EmptyState, LinkButton } from '@/components/ui'
import { createSaleOrderAction } from '../actions'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'New sale order — Accountant' }

export default async function NewSaleOrderPage() {
  const { business } = await requireBusiness()
  const [customers, items] = await Promise.all([
    prisma.party.findMany({ where: { businessId: business.id, type: { in: ['CUSTOMER', 'BOTH'] } }, orderBy: { name: 'asc' } }),
    prisma.item.findMany({ where: { businessId: business.id }, orderBy: { name: 'asc' } }),
  ])

  if (customers.length === 0) {
    return (
      <div className="grid gap-6">
        <PageHeader title="New sale order" />
        <EmptyState
          title="Add a customer first"
          description="An order needs a customer. Add one and come back."
          action={<LinkButton href="/parties/new" variant="secondary">Add a customer</LinkButton>}
        />
      </div>
    )
  }

  return (
    <div className="grid gap-6">
      <PageHeader title="New sale order" description="What a customer has ordered. Nothing is billed or taken from stock yet." />
      <DocumentLinesForm
        kind="sale-order"
        action={createSaleOrderAction}
        parties={customers.map((p) => ({ id: p.id, name: p.name, stateCode: p.stateCode }))}
        items={items.map((i) => ({ id: i.id, name: i.name, hsnCode: i.hsnCode ?? '', unit: i.unit, ...packFields(i), salePrice: String(i.salePrice), gstRatePct: String(i.gstRatePct) }))}
        businessStateCode={business.stateCode}
        today={todayISTString()}
      />
    </div>
  )
}
