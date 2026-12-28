import Link from 'next/link'
import { notFound } from 'next/navigation'
import Decimal from 'decimal.js'
import { requireBusiness } from '@/lib/tenant'
import { isOwner } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { formatINR } from '@/lib/gst'
import { whatsappLink } from '@/lib/whatsapp'
import { DetailHeader } from '@/components/detail-header'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { Card, CardHeader, Table, Th, Td, LinkButton, FormError, Button, StatusBadge } from '@/components/ui'
import { cancelPurchaseOrderAction, deletePurchaseOrderAction, reopenPurchaseOrderAction } from '../actions'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Purchase order — Accountant' }

const ERRORS: Record<string, string> = {
  'has-invoices': 'Supplier bills have been recorded against this order, so it cannot be deleted. Cancel it instead.',
  completed: 'This order has been fully received, so there is nothing left to cancel.',
}

export default async function PurchaseOrderDetailPage(props: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }) {
  const { id } = await props.params
  const { error } = await props.searchParams
  const { business, role } = await requireBusiness()
  // Staff never see cost prices, and what you pay a supplier is a cost
  const rupee = (v: Parameters<typeof formatINR>[0]) => (role === 'STAFF' ? '—' : `₹${formatINR(v)}`)

  const order = await prisma.purchaseOrder.findFirst({
    where: { id, businessId: business.id },
    include: {
      party: true,
      lines: { orderBy: { id: 'asc' } },
      purchases: { orderBy: [{ date: 'asc' }, { createdAt: 'asc' }], select: { id: true, billNo: true, date: true, total: true, status: true } },
    },
  })
  if (!order) notFound()

  const active = order.status === 'OPEN' || order.status === 'PARTIAL'
  const pending = order.lines.map((l) => Decimal.max(new Decimal(l.qty.toString()).minus(l.fulfilledQty.toString()), 0))
  const message =
    `Hello ${order.party.name}, this is ${business.name}. Please supply against our order ${order.number}:\n` +
    order.lines.map((l) => `• ${l.description} × ${Number(l.qty)} ${l.unit}`).join('\n') +
    `${order.expectedDate ? `\nWe need it by ${order.expectedDate.toLocaleDateString('en-IN', { timeZone: 'UTC' })}.` : ''} Thank you.`

  return (
    <div className="grid gap-6">
      <DetailHeader
        title={order.number}
        badge={<StatusBadge status={order.status} kind="order" />}
        summary={`${order.party.name} · ${order.date.toLocaleDateString('en-IN', { timeZone: 'UTC' })} · ${rupee(order.total)}`}
        primary={
          active
            ? <LinkButton href={`/purchases/new?order=${id}`}>Record bill</LinkButton>
            : <LinkButton href={whatsappLink(order.party.phone, message)} target="_blank">Share on WhatsApp</LinkButton>
        }
        secondary={active ? <LinkButton href={whatsappLink(order.party.phone, message)} target="_blank" variant="secondary">WhatsApp</LinkButton> : undefined}
        more={[
          { href: '/purchase-orders', label: 'Back to purchase orders' },
          ...(active ? [{ href: `/purchase-orders/${id}/edit`, label: 'Edit' }] : []),
        ]}
      />
      {error && ERRORS[error] && <FormError message={ERRORS[error]} />}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="grid gap-4 lg:col-span-2">
          <Card>
            <CardHeader
              title="Purchase order"
              description={order.expectedDate ? `Expected by ${order.expectedDate.toLocaleDateString('en-IN', { timeZone: 'UTC' })}` : undefined}
              action={<StatusBadge status={order.status} kind="order" />}
            />
            <div className="grid gap-4 p-4">
              <Table>
                <thead>
                  <tr><Th className="hidden sm:table-cell">#</Th><Th>Description</Th><Th numeric>Ordered</Th><Th numeric className="hidden sm:table-cell">Received</Th><Th numeric>Still to come</Th><Th numeric className="hidden sm:table-cell">Rate</Th><Th numeric>Amount</Th></tr>
                </thead>
                <tbody>
                  {order.lines.map((l, i) => (
                    <tr key={l.id} className="hover:bg-canvas">
                      <Td className="hidden sm:table-cell">{i + 1}</Td>
                      <Td>{l.description}</Td>
                      <Td numeric>{Number(l.qty)} {l.unit}</Td>
                      <Td numeric className="hidden sm:table-cell">{Number(l.fulfilledQty)}</Td>
                      <Td numeric className={pending[i].isZero() ? 'text-muted' : 'font-medium'}>{pending[i].toNumber()}</Td>
                      <Td numeric className="hidden sm:table-cell">{rupee(l.rate)}</Td>
                      <Td numeric>{rupee(l.lineTotal)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              <div className="flex justify-end">
                <div className="grid w-64 gap-1 text-sm">
                  <div className="flex justify-between"><span className="text-muted">Subtotal</span><span>{rupee(order.subTotal)}</span></div>
                  {(order.isInterState ? (
                    <div className="flex justify-between"><span className="text-muted">IGST</span><span>{rupee(order.igstAmt)}</span></div>
                  ) : (
                    <>
                      <div className="flex justify-between"><span className="text-muted">CGST</span><span>{rupee(order.cgstAmt)}</span></div>
                      <div className="flex justify-between"><span className="text-muted">SGST</span><span>{rupee(order.sgstAmt)}</span></div>
                    </>
                  ))}
                  <div className="flex justify-between border-t border-line pt-1 font-semibold"><span>Total</span><span>{rupee(order.total)}</span></div>
                </div>
              </div>
              {order.notes && (
                <div className="border-t border-line pt-3">
                  <p className="text-xs text-muted">Notes</p>
                  <p className="whitespace-pre-line text-sm">{order.notes}</p>
                </div>
              )}
            </div>
          </Card>

          <Card>
            <CardHeader title="Supplier bills recorded" description="Receiving part of an order is fine: what is left stays open." />
            {order.purchases.length === 0 ? (
              <p className="px-4 py-3 text-sm text-muted">Nothing received yet.</p>
            ) : (
              <Table>
                <thead><tr><Th>Bill no.</Th><Th>Date</Th><Th numeric>Total</Th><Th>Status</Th></tr></thead>
                <tbody>
                  {order.purchases.map((inv) => (
                    <tr key={inv.id} className="hover:bg-canvas">
                      <Td><Link href={`/purchases/${inv.id}`} className="font-medium text-brand hover:underline">{inv.billNo}</Link></Td>
                      <Td>{inv.date.toLocaleDateString('en-IN', { timeZone: 'UTC' })}</Td>
                      <Td numeric>{rupee(inv.total)}</Td>
                      <Td><StatusBadge status={inv.status} /></Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        </div>

        {isOwner(role) && (
          <div className="grid content-start gap-4">
            {order.status === 'CANCELLED' ? (
              <Card className="p-4">
                <h3 className="mb-1 text-sm font-semibold">Reopen this order</h3>
                <p className="mb-3 text-xs text-muted">Puts it back in the list of orders still to receive.</p>
                <form action={reopenPurchaseOrderAction}>
                  <input type="hidden" name="orderId" value={id} />
                  <Button type="submit" variant="secondary">Reopen order</Button>
                </form>
              </Card>
            ) : order.status !== 'CLOSED' ? (
              <Card className="p-4">
                <h3 className="mb-1 text-sm font-semibold">Cancel this order</h3>
                <p className="mb-3 text-xs text-muted">You no longer expect what is left. What you have already received stays received.</p>
                <ConfirmDeleteButton
                  action={cancelPurchaseOrderAction}
                  hiddenFields={{ orderId: id }}
                  triggerLabel="Cancel order"
                  title="Cancel this order?"
                  description="It will no longer count as goods on order. You can reopen it later."
                  confirmLabel="Cancel order"
                  cancelLabel="Keep order"
                />
              </Card>
            ) : null}
            <Card className="p-4">
              <h3 className="mb-1 text-sm font-semibold">Delete this order</h3>
              <p className="mb-3 text-xs text-muted">Only for a mistake: an order with bills against it cannot be deleted.</p>
              <ConfirmDeleteButton
                action={deletePurchaseOrderAction}
                hiddenFields={{ orderId: id }}
                triggerLabel="Delete order"
                title="Delete this order?"
                description="Permanently removes the order. This cannot be undone."
                confirmLabel="Delete order"
                cancelLabel="Keep order"
              />
            </Card>
          </div>
        )}
      </div>
    </div>
  )
}
