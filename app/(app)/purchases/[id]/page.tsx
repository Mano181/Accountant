import Link from 'next/link'
import { notFound } from 'next/navigation'
import { requireBusiness } from '@/lib/tenant'
import { isOwner } from '@/lib/roles'
import { accountOptions } from '@/lib/accounts'
import { formatINR, money, formatRupees } from '@/lib/gst'
import { PAYMENT_MODE_LABEL } from '@/lib/invoice-display'
import { recordPurchasePaymentAction, deletePurchaseAction } from '../actions'
import { DetailHeader } from '@/components/detail-header'
import { loadPurchaseDetail } from '@/lib/detail-loaders'
import { PaymentForm } from '@/components/payment-form'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import {
  Card,
  CardHeader,
  Table,
  Th,
  Td,
  LinkButton,
  FormError, StatusBadge
} from '@/components/ui'
import type { Metadata } from 'next'
import { todayISTString } from '@/lib/dates'

export const metadata: Metadata = { title: 'Purchase — Accountant' }

export default async function PurchaseDetailPage(
  props: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }
) {
  const { id } = await props.params
  const { error } = await props.searchParams
  const { business, role } = await requireBusiness()
  const accounts = await accountOptions(business.id)

  const purchase = await loadPurchaseDetail(business.id, id)
  if (!purchase) notFound()

  const due = money(purchase.total).minus(money(purchase.amountPaid))
  const today = todayISTString()
  const payable = due.greaterThan(0) && purchase.status !== 'CANCELLED'

  return (
    <div className="grid gap-6">
      <DetailHeader
        title={`Bill ${purchase.billNo}`}
        badge={<StatusBadge status={purchase.status} />}
        summary={
          <>
            {purchase.party.name} · {purchase.date.toLocaleDateString('en-IN')}
            {purchase.status !== 'CANCELLED' && (
              <>
                {' · '}
                {payable
                  ? <span className="font-medium text-danger">₹{formatINR(due)} owed</span>
                  : 'Paid in full'}
              </>
            )}
          </>
        }
        primary={payable ? <LinkButton href="#record-payment">Record payment</LinkButton> : undefined}
        more={[
          { href: '/purchases', label: 'Back to purchases' },
          ...(purchase.status !== 'CANCELLED' ? [{ href: `/purchases/${id}/edit`, label: 'Edit' }] : []),
          { href: `/purchases/new?from=${id}`, label: 'Duplicate' },
        ]}
      />

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Main column */}
        <div className="lg:col-span-2 grid gap-4">
          {error === 'has-payments' && (
            <FormError message="This bill has payments recorded against it, so it cannot be deleted." />
          )}
          {error === 'stock-sold' && (
            <FormError message="Some of these goods have already been sold, so the purchase cannot be cancelled." />
          )}

          <Card>
            <CardHeader
              title="Purchase bill"
              description={`${purchase.party.name} · ${purchase.date.toLocaleDateString('en-IN')} · ${purchase.isInterState ? 'IGST' : 'CGST + SGST'}`}
              action={<StatusBadge status={purchase.status} />}
            />
            <div className="p-4 grid gap-4">
              {/* Lines table */}
              <Table>
                <thead>
                  <tr>
                    <Th className="hidden sm:table-cell">#</Th>
                    <Th>Description</Th>
                    <Th numeric>Qty</Th>
                    <Th numeric>Rate</Th>
                    <Th numeric className="hidden sm:table-cell">GST%</Th>
                    <Th numeric>Amount</Th>
                  </tr>
                </thead>
                <tbody>
                  {purchase.lines.map((line, i) => (
                    <tr key={line.id} className="hover:bg-canvas">
                      <Td className="hidden sm:table-cell">{i + 1}</Td>
                      <Td>
                        {line.description}
                        <span className="block text-xs text-muted sm:hidden">{[line.hsnCode && `HSN ${line.hsnCode}`, `GST ${Number(line.gstRatePct)}%`].filter(Boolean).join(' · ')}</span>
                      </Td>
                      <Td numeric>{Number(line.qty)} {line.unit}</Td>
                      <Td numeric>₹{formatINR(line.rate)}</Td>
                      <Td numeric className="hidden sm:table-cell">{Number(line.gstRatePct)}%</Td>
                      <Td numeric>₹{formatINR(line.lineTotal)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>

              {/* Totals */}
              <div className="flex justify-end">
                <div className="w-64 grid gap-1 text-sm">
                  <div className="flex justify-between">
                    <span className="text-muted">Taxable value</span>
                    <span>₹{formatINR(purchase.subTotal)}</span>
                  </div>
                  {purchase.isInterState ? (
                    <div className="flex justify-between">
                      <span className="text-muted">IGST</span>
                      <span>₹{formatINR(purchase.igstAmt)}</span>
                    </div>
                  ) : (
                    <>
                      <div className="flex justify-between">
                        <span className="text-muted">CGST</span>
                        <span>₹{formatINR(purchase.cgstAmt)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted">SGST</span>
                        <span>₹{formatINR(purchase.sgstAmt)}</span>
                      </div>
                    </>
                  )}
                  {!money(purchase.roundOff).isZero() && (
                    <div className="flex justify-between">
                      <span className="text-muted">Round off</span>
                      <span>{formatRupees(purchase.roundOff)}</span>
                    </div>
                  )}
                  <div className="flex justify-between border-t border-line pt-1 font-semibold">
                    <span>Total</span>
                    <span>₹{formatINR(purchase.total)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted">Paid</span>
                    <span>₹{formatINR(purchase.amountPaid)}</span>
                  </div>
                  <div className={`flex justify-between font-medium ${due.greaterThan(0) ? 'text-danger' : 'text-positive'}`}>
                    <span>Balance owed</span>
                    <span>₹{formatINR(due)}</span>
                  </div>
                </div>
              </div>

              {purchase.notes && (
                <div className="border-t border-line pt-3">
                  <p className="text-xs text-muted">Notes</p>
                  <p className="text-sm whitespace-pre-line">{purchase.notes}</p>
                </div>
              )}
            </div>
          </Card>
        </div>

        {/* Right column */}
        <div className="grid gap-4 content-start">
          {/* Record payment */}
          <Card id="record-payment" className="scroll-mt-20">
            <CardHeader
              title="Record a payment"
              description={due.greaterThan(0) ? `₹${formatINR(due)} still due.` : 'This bill is settled.'}
            />
            <div className="p-4">
              {due.greaterThan(0) ? (
                <PaymentForm
                accounts={accounts}
                  action={recordPurchasePaymentAction}
                  targetId={id}
                  dueAmount={due.toFixed(2)}
                  today={today}
                  idField="purchaseId"
                  amountLabel="Amount paid"
                  direction="out"
                />
              ) : (
                <p className="text-sm text-muted">Nothing left to pay.</p>
              )}
            </div>
          </Card>

          {/* Payments made */}
          <Card>
            <CardHeader title="Payments made" />
            <div className="divide-y divide-line">
              {purchase.allocations.length === 0 ? (
                <p className="px-4 py-3 text-sm text-muted">No payments yet.</p>
              ) : (
                purchase.allocations.map((alloc) => (
                  <div key={alloc.id} className="px-4 py-2 text-sm">
                    <span className="font-medium">₹{formatINR(alloc.amount)}</span>
                    <span className="text-muted ml-2">{alloc.payment.date.toLocaleDateString('en-IN')}</span>
                    <span className="text-muted ml-1">· {PAYMENT_MODE_LABEL[alloc.payment.mode]}</span>
                    {alloc.payment.reference && <span className="text-muted"> · {alloc.payment.reference}</span>}
                    {isOwner(role) && <Link href={`/payment-outs/${alloc.paymentId}/edit?purchase=${id}`} className="ml-2 text-brand hover:underline">Edit</Link>}
                  </div>
                ))
              )}
            </div>
          </Card>

          {/* Cancel */}
          {isOwner(role) && (
            <Card className="p-4">
              <h3 className="mb-1 text-sm font-semibold">Cancel this purchase</h3>
              <p className="mb-3 text-xs text-muted">
                {purchase.status === 'CANCELLED'
                  ? 'This purchase has been cancelled.'
                  : purchase.allocations.length > 0
                  ? 'Not available once a payment is recorded.'
                  : 'Marks the purchase as cancelled and returns its stock.'}
              </p>
              <ConfirmDeleteButton
                action={deletePurchaseAction}
                hiddenFields={{ purchaseId: id }}
                triggerLabel="Cancel purchase"
                title="Cancel this purchase?"
                description="Marks the purchase as cancelled and returns its stock. The record is kept for audit."
                confirmLabel="Cancel purchase"
                cancelLabel="Keep purchase"
                disabled={purchase.allocations.length > 0 || purchase.status === 'CANCELLED'}
              />
            </Card>
          )}
        </div>
      </div>
    </div>
  )
}
