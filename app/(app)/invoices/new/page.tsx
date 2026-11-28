import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { partyOutstanding } from '@/lib/balances'
import { formatINR } from '@/lib/gst'
import { createInvoiceAction } from '../actions'
import { InvoiceForm } from '@/components/invoice-form'
import { PageHeader } from '@/components/ui'
import type { Metadata } from 'next'
import { todayISTString } from '@/lib/dates'

export const metadata: Metadata = { title: 'New invoice — Accountant' }

export default async function NewInvoicePage() {
  const { business } = await requireBusiness()

  const [customers, items, outstandingMap] = await Promise.all([
    prisma.party.findMany({
      where: { businessId: business.id, type: { in: ['CUSTOMER', 'BOTH'] } },
      orderBy: { name: 'asc' },
    }),
    prisma.item.findMany({
      where: { businessId: business.id },
      orderBy: { name: 'asc' },
    }),
    partyOutstanding(business.id),
  ])

  const partyOutstandingRecord: Record<string, string> = {}
  for (const [id, amt] of outstandingMap) {
    if (amt.greaterThan(0)) partyOutstandingRecord[id] = formatINR(amt)
  }

  const today = todayISTString()

  return (
    <div>
      <PageHeader title="New invoice" />
      <InvoiceForm
        action={createInvoiceAction}
        parties={customers.map((p) => ({
          id: p.id,
          name: p.name,
          stateCode: p.stateCode,
        }))}
        items={items.map((i) => ({
          id: i.id,
          name: i.name,
          barcode: i.barcode ?? '',
          hsnCode: i.hsnCode ?? '',
          unit: i.unit,
          salePrice: String(i.salePrice),
          gstRatePct: String(i.gstRatePct),
          stockQty: String(i.stockQty),
        }))}
        businessStateCode={business.stateCode}
        businessId={business.id}
        businessHasGstin={Boolean(business.gstin)}
        today={today}
        partyOutstanding={partyOutstandingRecord}
        defaultPaymentTermsDays={business.defaultPaymentTermsDays}
      />
    </div>
  )
}
