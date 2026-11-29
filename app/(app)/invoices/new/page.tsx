import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { partyOutstanding } from '@/lib/balances'
import { formatINR } from '@/lib/gst'
import { createInvoiceAction } from '../actions'
import { InvoiceForm } from '@/components/invoice-form'
import { PageHeader } from '@/components/ui'
import { redirect } from 'next/navigation'
import Decimal from 'decimal.js'
import type { Metadata } from 'next'
import { todayISTString } from '@/lib/dates'

export const metadata: Metadata = { title: 'New invoice — Accountant' }

export default async function NewInvoicePage(props: { searchParams: Promise<{ from?: string; order?: string }> }) {
  const { from, order: orderId } = await props.searchParams
  const { business } = await requireBusiness()

  // ?order=<sale order id> bills what the order still has pending
  const order = orderId
    ? await prisma.saleOrder.findFirst({
        where: { id: orderId, businessId: business.id },
        include: { lines: { orderBy: { id: 'asc' } }, party: { select: { stateCode: true } } },
      })
    : null
  if (orderId && (!order || order.status === 'CANCELLED' || order.status === 'CLOSED')) redirect(order ? `/sale-orders/${order.id}` : '/sale-orders')

  // ?from=<invoice id> starts a new invoice from an existing one (lines, customer, notes); dates and payments start fresh
  const source = from
    ? await prisma.invoice.findFirst({ where: { id: from, businessId: business.id }, include: { lines: { orderBy: { id: 'asc' } } } })
    : null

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

  // Customers with a credit limit, and what they owe now, so the form can warn before a bill goes over it
  const creditInfo: Record<string, { limit: number; due: number }> = {}
  for (const p of customers) {
    if (p.creditLimit) creditInfo[p.id] = { limit: Number(p.creditLimit), due: Math.max(0, outstandingMap.get(p.id)?.toNumber() ?? 0) }
  }

  const today = todayISTString()
  const dueDate = (() => {
    if (!business.defaultPaymentTermsDays) return ''
    const d = new Date(`${today}T00:00:00.000Z`)
    d.setUTCDate(d.getUTCDate() + business.defaultPaymentTermsDays)
    return d.toISOString().slice(0, 10)
  })()

  return (
    <div>
      <PageHeader
        title="New invoice"
        description={order ? `Billing sale order ${order.number}. Change a quantity to bill only part of it.` : source ? `Copied from ${source.number}. Check the date and rates before saving.` : undefined}
      />
      <InvoiceForm
        saveAndNew={!order}
        saleOrderId={order?.id}
        action={createInvoiceAction}
        parties={customers.map((p) => ({
          id: p.id,
          name: p.name,
          stateCode: p.stateCode,
          priceLevel: p.priceLevel,
        }))}
        creditInfo={creditInfo}
        items={items.map((i) => ({
          id: i.id,
          name: i.name,
          barcode: i.barcode ?? '',
          hsnCode: i.hsnCode ?? '',
          unit: i.unit,
          salePrice: String(i.salePrice),
          wholesalePrice: i.wholesalePrice ? String(i.wholesalePrice) : '',
          gstRatePct: String(i.gstRatePct),
          stockQty: String(i.stockQty),
        }))}
        businessStateCode={business.stateCode}
        businessId={business.id}
        businessHasGstin={Boolean(business.gstin)}
        today={today}
        partyOutstanding={partyOutstandingRecord}
        defaultPaymentTermsDays={business.defaultPaymentTermsDays}
        defaultValues={order ? {
          partyId: order.partyId,
          date: today,
          dueDate,
          placeOfSupplyState: order.party.stateCode ?? business.stateCode,
          isGst: order.isGst,
          ewayBillNo: '',
          notes: order.notes ?? '',
          // Only what is still pending, at the order's own rates
          lines: order.lines
            .map((l) => ({ l, pending: Decimal.max(new Decimal(l.qty.toString()).minus(l.fulfilledQty.toString()), 0) }))
            .filter(({ pending }) => pending.greaterThan(0))
            .map(({ l, pending }) => ({
              itemId: l.itemId ?? '',
              description: l.description,
              hsnCode: l.hsnCode ?? '',
              qty: pending.toString(),
              unit: l.unit,
              rate: String(l.rate),
              discountPct: String(l.discountPct),
              gstRatePct: String(l.gstRatePct),
            })),
        } : source ? {
          partyId: source.partyId ?? '',
          date: today,
          dueDate,
          placeOfSupplyState: source.placeOfSupplyState,
          isGst: source.isGst,
          ewayBillNo: '',
          notes: source.notes ?? '',
          lines: source.lines.map((l) => ({
            itemId: l.itemId ?? '',
            description: l.description,
            hsnCode: l.hsnCode ?? '',
            qty: String(l.qty),
            unit: l.unit,
            rate: String(l.rate),
            discountPct: String(l.discountPct),
            gstRatePct: String(l.gstRatePct),
          })),
        } : undefined}
      />
    </div>
  )
}
