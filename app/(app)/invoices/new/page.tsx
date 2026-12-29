import { packFields, priceIn } from '@/lib/units'
import { requireBusiness } from '@/lib/tenant'
import { isOwner } from '@/lib/roles'
import { unitCost } from '@/lib/bill-profit'
import { prisma } from '@/lib/db'
import { partyOutstanding } from '@/lib/balances'
import { formatINR } from '@/lib/gst'
import { accountOptions } from '@/lib/accounts'
import { createInvoiceAction } from '../actions'
import { InvoiceForm } from '@/components/invoice-form'
import { PageHeader } from '@/components/ui'
import { redirect } from 'next/navigation'
import Decimal from 'decimal.js'
import type { Metadata } from 'next'
import { todayISTString } from '@/lib/dates'
import { parseChallanIds } from '@/lib/challans'

export const metadata: Metadata = { title: 'New invoice — Accountant' }

export default async function NewInvoicePage(props: { searchParams: Promise<{ from?: string; order?: string; estimate?: string; challan?: string | string[]; party?: string }> }) {
  const { from, order: orderId, estimate: estimateId, challan: challanParam, party } = await props.searchParams
  const { business, role } = await requireBusiness()

  // ?order=<sale order id> bills what the order still has pending
  const order = orderId
    ? await prisma.saleOrder.findFirst({
        where: { id: orderId, businessId: business.id },
        include: { lines: { orderBy: { id: 'asc' } }, party: { select: { stateCode: true } } },
      })
    : null
  if (orderId && (!order || order.status === 'CANCELLED' || order.status === 'CLOSED')) redirect(order ? `/sale-orders/${order.id}` : '/sale-orders')

  // ?estimate=<estimate id> opens the estimate's lines for review; saving converts it
  const estimate = estimateId
    ? await prisma.estimate.findFirst({
        where: { id: estimateId, businessId: business.id },
        include: { lines: { orderBy: { id: 'asc' } }, party: { select: { stateCode: true } } },
      })
    : null
  if (estimateId && !estimate) redirect('/estimates')
  if (estimate?.status === 'ACCEPTED') redirect(`/estimates/${estimate.id}?error=already-converted`)

  // ?challan=<id>[,<id>...] bills delivery challans (all open, all one customer) at today's prices
  const challanIds = parseChallanIds(Array.isArray(challanParam) ? challanParam.join(',') : challanParam)
  const challans = challanIds.length
    ? await prisma.deliveryChallan.findMany({
        where: { id: { in: challanIds }, businessId: business.id },
        include: { lines: { orderBy: { id: 'asc' } }, party: { select: { stateCode: true, priceLevel: true } } },
        orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
      })
    : []
  if (challanIds.length && (challans.length !== challanIds.length || challans.some((c) => c.status !== 'OPEN' || c.partyId !== challans[0].partyId))) {
    redirect(challans.length === 1 ? `/delivery-challans/${challans[0].id}` : '/delivery-challans')
  }

  // ?from=<invoice id> starts a new invoice from an existing one (lines, customer, notes); dates and payments start fresh
  const source = from
    ? await prisma.invoice.findFirst({ where: { id: from, businessId: business.id }, include: { lines: { orderBy: { id: 'asc' } } } })
    : null

  const [customers, items, outstandingMap, accounts] = await Promise.all([
    prisma.party.findMany({
      where: { businessId: business.id, type: { in: ['CUSTOMER', 'BOTH'] } },
      orderBy: { name: 'asc' },
    }),
    prisma.item.findMany({
      where: { businessId: business.id },
      orderBy: { name: 'asc' },
    }),
    partyOutstanding(business.id),
    accountOptions(business.id),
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
    <div className="grid gap-6">
      <PageHeader
        title="New invoice"
        description={challans.length ? `Billing delivery challan${challans.length === 1 ? '' : 's'} ${challans.map((c) => c.number).join(', ')} at today's prices. Check the rates, then save to create the invoice.` : estimate ? `Converting estimate ${estimate.number}. Check the date and rates, then save to create the invoice.` : order ? `Billing sale order ${order.number}. Change a quantity to bill only part of it.` : source ? `Copied from ${source.number}. Check the date and rates before saving.` : undefined}
      />
      <InvoiceForm
        splitSave
        saveAndNew={!order && !estimate && !challans.length}
        saleOrderId={order?.id}
        estimateId={estimate?.id}
        challanIds={challans.length ? challans.map((c) => c.id).join(',') : undefined}
        accounts={accounts}
        initialPartyId={customers.some((c) => c.id === party) ? party : undefined}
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
        today={today}
        partyOutstanding={partyOutstandingRecord}
        defaultPaymentTermsDays={business.defaultPaymentTermsDays}
        defaultValues={challans.length ? {
          partyId: challans[0].partyId,
          date: today,
          dueDate,
          placeOfSupplyState: challans[0].party.stateCode ?? business.stateCode,
          isGst: true,
          ewayBillNo: '',
          notes: '',
          // The challans' lines at each item's current price (wholesale for a wholesale customer)
          lines: challans.flatMap((c) => c.lines).map((l) => {
            const item = l.itemId ? items.find((i) => i.id === l.itemId) : undefined
            return {
              itemId: l.itemId ?? '',
              description: l.description,
              hsnCode: l.hsnCode ?? item?.hsnCode ?? '',
              qty: String(l.qty),
              unit: l.unit,
              rate: item ? priceIn({ unit: item.unit, ...packFields(item), price: String(item.salePrice), wholesalePrice: item.wholesalePrice ? String(item.wholesalePrice) : '' }, l.unit, challans[0].party.priceLevel) : '',
              discountPct: '0',
              gstRatePct: item ? String(item.gstRatePct) : '18',
            }
          }),
        } : order ? {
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
        } : estimate ? {
          partyId: estimate.partyId,
          date: today,
          dueDate,
          placeOfSupplyState: estimate.party.stateCode ?? business.stateCode,
          isGst: estimate.isGst,
          ewayBillNo: '',
          notes: estimate.notes ?? '',
          lines: estimate.lines.map((l) => ({
            itemId: l.itemId ?? '',
            description: l.description,
            hsnCode: l.hsnCode ?? '',
            qty: String(l.qty),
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
