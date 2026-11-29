import Link from 'next/link'
import { notFound } from 'next/navigation'
import Decimal from 'decimal.js'
import { requireBusiness } from '@/lib/tenant'
import { isOwner } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { formatINR } from '@/lib/gst'
import { ORDER_STATUS_LABEL, ORDER_STATUS_TONE } from '@/lib/orders'
import { STATUS_TONE, STATUS_LABEL } from '@/lib/invoice-display'
import { whatsappLink } from '@/lib/whatsapp'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { PageHeader, Card, CardHeader, Table, Th, Td, Badge, LinkButton, FormError, Button } from '@/components/ui'
import { cancelSaleOrderAction, deleteSaleOrderAction, reopenSaleOrderAction } from '../actions'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Sale order — Accountant' }

const ERRORS: Record<string, string> = {
  'has-invoices': 'Invoices have been raised against this order, so it cannot be deleted. Cancel it instead.',
  completed: 'This order is fully billed, so there is nothing left to cancel.',
}

export default async function SaleOrderDetailPage(props: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }) {
  const { id } = await props.params
  const { error } = await props.searchParams
  const { business, role } = await requireBusiness()

  const order = await prisma.saleOrder.findFirst({
    where: { id, businessId: business.id },
    include: {
      party: true,
      lines: { orderBy: { id: 'asc' } },
      invoices: { orderBy: [{ date: 'asc' }, { createdAt: 'asc' }], select: { id: true, number: true, date: true, total: true, status: true } },
    },
  })
  if (!order) notFound()

  const active = order.status === 'OPEN' || order.status === 'PARTIAL'
  const pending = order.lines.map((l) => Decimal.max(new Decimal(l.qty.toString()).minus(l.fulfilledQty.toString()), 0))
  const message =
    `Hello ${order.party.name}, this confirms your order ${order.number} with ${business.name}:\n` +
    order.lines.map((l) => `• ${l.description} × ${Number(l.qty)} ${l.unit}`).join('\n') +
    `\nTotal ₹${formatINR(order.total)}.${order.expectedDate ? ` We will deliver by ${order.expectedDate.toLocaleDateString('en-IN', { timeZone: 'UTC' })}.` : ''} Thank you.`

  return (
    <div className="grid gap-6">
      <PageHeader
        title={order.number}
        description={`${order.party.name} · ${order.date.toLocaleDateString('en-IN', { timeZone: 'UTC' })}`}
        action={
          <div className="flex flex-wrap gap-2">
            <LinkButton href="/sale-orders" variant="secondary">Back</LinkButton>
            <LinkButton href={whatsappLink(order.party.phone, message)} target="_blank" variant="secondary">WhatsApp</LinkButton>
            {active && <LinkButton href={`/sale-orders/${id}/edit`} variant="secondary">Edit</LinkButton>}
            {active && <LinkButton href={`/invoices/new?order=${id}`}>Create invoice</LinkButton>}
          </div>
        }
      />
      {error && ERRORS[error] && <FormError message={ERRORS[error]} />}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="grid gap-4 lg:col-span-2">
          <Card>
            <CardHeader
              title={order.isGst ? 'GST order' : 'Order (non-GST)'}
              description={order.expectedDate ? `Expected by ${order.expectedDate.toLocaleDateString('en-IN', { timeZone: 'UTC' })}` : undefined}
              action={<Badge tone={ORDER_STATUS_TONE[order.status]}>{ORDER_STATUS_LABEL[order.status]}</Badge>}
            />
            <div className="grid gap-4 p-4">
              <Table>
                <thead>
                  <tr><Th>#</Th><Th>Description</Th><Th numeric>Ordered</Th><Th numeric>Billed</Th><Th numeric>Still to bill</Th><Th numeric>Rate</Th><Th numeric>Amount</Th></tr>
                </thead>
                <tbody>
                  {order.lines.map((l, i) => (
                    <tr key={l.id} className="hover:bg-canvas">
                      <Td>{i + 1}</Td>
                      <Td>{l.description}</Td>
                      <Td numeric>{Number(l.qty)} {l.unit}</Td>
                      <Td numeric>{Number(l.fulfilledQty)}</Td>
                      <Td numeric className={pending[i].isZero() ? 'text-muted' : 'font-medium'}>{pending[i].toNumber()}</Td>
                      <Td numeric>₹{formatINR(l.rate)}</Td>
                      <Td numeric>₹{formatINR(l.lineTotal)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              <div className="flex justify-end">
                <div className="grid w-64 gap-1 text-sm">
                  <div className="flex justify-between"><span className="text-muted">Subtotal</span><span>₹{formatINR(order.subTotal)}</span></div>
                  {order.isGst && (order.isInterState ? (
                    <div className="flex justify-between"><span className="text-muted">IGST</span><span>₹{formatINR(order.igstAmt)}</span></div>
                  ) : (
                    <>
                      <div className="flex justify-between"><span className="text-muted">CGST</span><span>₹{formatINR(order.cgstAmt)}</span></div>
                      <div className="flex justify-between"><span className="text-muted">SGST</span><span>₹{formatINR(order.sgstAmt)}</span></div>
                    </>
                  ))}
                  <div className="flex justify-between border-t border-line pt-1 font-semibold"><span>Total</span><span>₹{formatINR(order.total)}</span></div>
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
            <CardHeader title="Invoices raised" description="Billing part of an order is fine: what is left stays open." />
            {order.invoices.length === 0 ? (
              <p className="px-4 py-3 text-sm text-muted">Nothing billed yet.</p>
            ) : (
              <Table>
                <thead><tr><Th>Invoice</Th><Th>Date</Th><Th numeric>Total</Th><Th>Status</Th></tr></thead>
                <tbody>
                  {order.invoices.map((inv) => (
                    <tr key={inv.id} className="hover:bg-canvas">
                      <Td><Link href={`/invoices/${inv.id}`} className="font-medium text-brand hover:underline">{inv.number}</Link></Td>
                      <Td>{inv.date.toLocaleDateString('en-IN', { timeZone: 'UTC' })}</Td>
                      <Td numeric>₹{formatINR(inv.total)}</Td>
                      <Td><Badge tone={STATUS_TONE[inv.status]}>{STATUS_LABEL[inv.status]}</Badge></Td>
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
                <p className="mb-3 text-xs text-muted">Puts it back in the list of orders still to bill.</p>
                <form action={reopenSaleOrderAction}>
                  <input type="hidden" name="orderId" value={id} />
                  <Button type="submit" variant="secondary">Reopen order</Button>
                </form>
              </Card>
            ) : order.status !== 'CLOSED' ? (
              <Card className="p-4">
                <h3 className="mb-1 text-sm font-semibold">Cancel this order</h3>
                <p className="mb-3 text-xs text-muted">The customer no longer wants what is left. What you have already billed stays billed.</p>
                <ConfirmDeleteButton
                  action={cancelSaleOrderAction}
                  hiddenFields={{ orderId: id }}
                  triggerLabel="Cancel order"
                  title="Cancel this order?"
                  description="It will no longer count as an order to deliver. You can reopen it later."
                  confirmLabel="Cancel order"
                  cancelLabel="Keep order"
                />
              </Card>
            ) : null}
            <Card className="p-4">
              <h3 className="mb-1 text-sm font-semibold">Delete this order</h3>
              <p className="mb-3 text-xs text-muted">Only for a mistake: an order that has been billed cannot be deleted.</p>
              <ConfirmDeleteButton
                action={deleteSaleOrderAction}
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
