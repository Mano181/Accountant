import { packFields } from '@/lib/units'
import { notFound } from 'next/navigation'
import { requireBusiness } from '@/lib/tenant'
import { isOwner } from '@/lib/roles'
import { unitCost } from '@/lib/bill-profit'
import { prisma } from '@/lib/db'
import { updateInvoiceAction } from '../../actions'
import { InvoiceForm } from '@/components/invoice-form'
import { PageHeader } from '@/components/ui'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Edit invoice — Accountant' }

export default async function EditInvoicePage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params
  const { business, role } = await requireBusiness()

  const [invoice, customers, items] = await Promise.all([
    prisma.invoice.findFirst({
      where: { id, businessId: business.id },
      include: { lines: { orderBy: { id: 'asc' } } },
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

  if (!invoice) notFound()

  const action = updateInvoiceAction.bind(null, id)

  return (
    <div className="grid gap-6">
      <PageHeader title={`Edit invoice ${invoice.number}`} />
      <InvoiceForm
        invoiceId={id}
        action={action}
        parties={customers.map((p) => ({ id: p.id, name: p.name, stateCode: p.stateCode, priceLevel: p.priceLevel }))}
        items={items.map((i) => ({
          id: i.id,
          name: i.name,
          barcode: i.barcode ?? '',
          hsnCode: i.hsnCode ?? '',
          unit: i.unit, ...packFields(i),
          salePrice: String(i.salePrice),
          wholesalePrice: i.wholesalePrice ? String(i.wholesalePrice) : '',
          gstRatePct: String(i.gstRatePct),
          stockQty: String(i.stockQty),
          // Cost only ever leaves the server for the owner
          ...(isOwner(role) ? { cost: unitCost(i) } : {}),
        }))}
        businessStateCode={business.stateCode}
        businessId={business.id}
        businessHasGstin={Boolean(business.gstin)}
        today={invoice.date.toISOString().slice(0, 10)}
        defaultValues={{
          partyId: invoice.partyId ?? '',
          date: invoice.date.toISOString().slice(0, 10),
          dueDate: invoice.dueDate ? invoice.dueDate.toISOString().slice(0, 10) : '',
          placeOfSupplyState: invoice.placeOfSupplyState,
          isGst: invoice.isGst,
          ewayBillNo: invoice.ewayBillNo ?? '',
          notes: invoice.notes ?? '',
          lines: invoice.lines.map((l) => ({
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
