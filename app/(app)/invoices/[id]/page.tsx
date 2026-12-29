import Link from 'next/link'
import { notFound } from 'next/navigation'
import { requireBusiness } from '@/lib/tenant'
import { isOwner } from '@/lib/roles'
import { accountOptions } from '@/lib/accounts'
import { hsnSummary, formatINR, amountInWords, money, formatRupees } from '@/lib/gst'
import { PAYMENT_MODE_LABEL } from '@/lib/invoice-display'
import { stateLabel } from '@/lib/states'
import { recordPaymentAction } from '../actions'
import { deleteInvoiceAction } from '../actions'
import { PaymentForm } from '@/components/payment-form'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { InvoicePrintButton } from '@/components/invoice-print-button'
import { ThenAction } from '@/components/then-action'
import { ShareDocumentButton } from '@/components/share-document-button'
import { invoiceWhatsappUrl } from '@/lib/whatsapp'
import { loadInvoiceDetail } from '@/lib/detail-loaders'
import { DetailHeader } from '@/components/detail-header'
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

export const metadata: Metadata = { title: 'Invoice — Accountant' }

export default async function InvoiceDetailPage(
  props: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }
) {
  const { id } = await props.params
  const { error } = await props.searchParams
  const { business, role } = await requireBusiness()
  const accounts = await accountOptions(business.id)

  const invoice = await loadInvoiceDetail(business.id, id)
  if (!invoice) notFound()

  const due = money(invoice.total).minus(money(invoice.amountPaid))
  const today = todayISTString()
  const payable = due.greaterThan(0) && invoice.status !== 'CANCELLED'

  const whatsappUrl = invoiceWhatsappUrl(invoice, business.name)
  const share = {
    pdfUrl: `/api/invoices/${id}/pdf`,
    filename: `${invoice.number.replace(/\//g, '-')}.pdf`,
    title: `Invoice ${invoice.number}`,
    text: `Invoice ${invoice.number} for ₹${formatINR(invoice.total)} from ${business.name}`,
  }
  const hsn = invoice.isGst ? hsnSummary(invoice.lines.map((l) => ({
    hsnCode: l.hsnCode,
    gstRatePct: l.gstRatePct,
    taxableValue: l.taxableValue,
    cgstAmt: l.cgstAmt,
    sgstAmt: l.sgstAmt,
    igstAmt: l.igstAmt,
  }))) : []

  return (
    <div className="grid gap-6">
      <ThenAction invoiceId={id} whatsappUrl={whatsappUrl} share={share} />
      <DetailHeader
        title={invoice.number}
        badge={<StatusBadge status={invoice.status} />}
        summary={
          <>
            {invoice.party?.name ?? 'Walk-in Customer'} · {invoice.date.toLocaleDateString('en-IN')}
            {invoice.status !== 'CANCELLED' && (
              <>
                {' · '}
                {payable
                  ? <span className="font-medium text-danger">₹{formatINR(due)} due</span>
                  : 'Paid in full'}
              </>
            )}
          </>
        }
        primary={
          payable ? (
            <LinkButton href="#record-payment">Record payment</LinkButton>
          ) : (
            <ShareDocumentButton {...share} whatsappUrl={whatsappUrl} />
          )
        }
        secondary={
          <>
            {payable && <ShareDocumentButton {...share} whatsappUrl={whatsappUrl} variant="secondary" />}
            <InvoicePrintButton invoiceId={id} />
            <LinkButton href={`/api/invoices/${id}/pdf`} target="_blank" prefetch={false} variant="secondary">
              Download PDF
            </LinkButton>
          </>
        }
        more={[
          { href: '/invoices', label: 'Back to invoices' },
          ...(invoice.status !== 'CANCELLED' ? [{ href: `/invoices/${id}/edit`, label: 'Edit' }] : []),
          ...(invoice.status !== 'CANCELLED' ? [{ href: whatsappUrl, label: 'WhatsApp (text only)', target: '_blank' }] : []),
          { href: `/invoices/${id}/receipt`, label: 'Print on thermal' },
          { href: '/invoices/new', label: 'New invoice' },
          { href: `/invoices/new?from=${id}`, label: 'Duplicate' },
          ...(invoice.isGst ? [{ href: `/api/invoices/${id}/einvoice`, label: 'E-Invoice JSON' }] : []),
        ]}
      />

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Main column */}
        <div className="lg:col-span-2 grid gap-4">
          {error === 'has-payments' && (
            <FormError message="This invoice has payments recorded against it, so it cannot be deleted." />
          )}

          <Card>
            <CardHeader
              title={invoice.isGst ? 'Tax invoice' : 'Bill (non-GST)'}
              description={
                invoice.isGst
                  ? `Place of supply ${stateLabel(invoice.placeOfSupplyState)} · ${invoice.isInterState ? 'IGST' : 'CGST + SGST'}`
                  : 'No GST charged.'
              }
              action={<StatusBadge status={invoice.status} />}
            />
            <div className="p-4 grid gap-4">
              {/* Details */}
              <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
                <div>
                  <p className="text-xs text-muted">Billed to</p>
                  <p className="font-medium">{invoice.party?.name ?? 'Walk-in Customer'}</p>
                </div>
                <div>
                  <p className="text-xs text-muted">Customer GSTIN</p>
                  <p className="font-mono text-xs">{invoice.party?.gstin ?? 'Unregistered'}</p>
                </div>
                {invoice.party?.billingAddress && (
                  <div>
                    <p className="text-xs text-muted">Billing address</p>
                    <p className="whitespace-pre-line">{invoice.party.billingAddress}</p>
                  </div>
                )}
                {invoice.dueDate && (
                  <div>
                    <p className="text-xs text-muted">Due date</p>
                    <p>{invoice.dueDate.toLocaleDateString('en-IN')}</p>
                  </div>
                )}
              </div>

              {/* Lines table */}
              <Table>
                <thead>
                  <tr>
                    <Th className="hidden sm:table-cell">#</Th>
                    <Th>Description</Th>
                    <Th className="hidden sm:table-cell">HSN</Th>
                    <Th numeric>Qty</Th>
                    <Th numeric>Rate</Th>
                    {invoice.isGst && <Th numeric className="hidden sm:table-cell">Taxable</Th>}
                    {invoice.isGst && <Th numeric className="hidden sm:table-cell">GST%</Th>}
                    <Th numeric>Amount</Th>
                  </tr>
                </thead>
                <tbody>
                  {invoice.lines.map((line, i) => (
                    <tr key={line.id} className="hover:bg-canvas">
                      <Td className="hidden sm:table-cell">{i + 1}</Td>
                      <Td>
                        {line.description}
                        <span className="block text-xs text-muted sm:hidden">{[line.hsnCode && `HSN ${line.hsnCode}`, invoice.isGst && `GST ${Number(line.gstRatePct)}%`].filter(Boolean).join(' · ')}</span>
                      </Td>
                      <Td className="hidden sm:table-cell">{line.hsnCode ?? '—'}</Td>
                      <Td numeric>{Number(line.qty)} {line.unit}</Td>
                      <Td numeric>₹{formatINR(line.rate)}</Td>
                      {invoice.isGst && <Td numeric className="hidden sm:table-cell">₹{formatINR(line.taxableValue)}</Td>}
                      {invoice.isGst && <Td numeric className="hidden sm:table-cell">{Number(line.gstRatePct)}%</Td>}
                      <Td numeric>₹{formatINR(line.lineTotal)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>

              {/* Totals */}
              <div className="flex justify-end">
                <div className="w-64 grid gap-1 text-sm">
                  <div className="flex justify-between">
                    <span className="text-muted">{invoice.isGst ? 'Taxable value' : 'Subtotal'}</span>
                    <span className="money">₹{formatINR(invoice.subTotal)}</span>
                  </div>
                  {money(invoice.discountAmt).greaterThan(0) && (
                    <div className="flex justify-between">
                      <span className="text-muted">Discount</span>
                      <span className="money">−₹{formatINR(invoice.discountAmt)}</span>
                    </div>
                  )}
                  {invoice.isGst && (
                    invoice.isInterState ? (
                      <div className="flex justify-between">
                        <span className="text-muted">IGST</span>
                        <span className="money">₹{formatINR(invoice.igstAmt)}</span>
                      </div>
                    ) : (
                      <>
                        <div className="flex justify-between">
                          <span className="text-muted">CGST</span>
                          <span className="money">₹{formatINR(invoice.cgstAmt)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-muted">SGST</span>
                          <span className="money">₹{formatINR(invoice.sgstAmt)}</span>
                        </div>
                      </>
                    )
                  )}
                  {!money(invoice.roundOff).isZero() && (
                    <div className="flex justify-between">
                      <span className="text-muted">Round off</span>
                      <span className="money">{formatRupees(invoice.roundOff)}</span>
                    </div>
                  )}
                  <div className="flex justify-between border-t border-line pt-1 font-semibold">
                    <span>Total</span>
                    <span className="money">₹{formatINR(invoice.total)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted">Received</span>
                    <span className="money">₹{formatINR(invoice.amountPaid)}</span>
                  </div>
                  <div className={`flex justify-between font-medium ${due.greaterThan(0) ? 'text-danger' : 'text-positive'}`}>
                    <span>Balance due</span>
                    <span className="money">₹{formatINR(due)}</span>
                  </div>
                </div>
              </div>

              <p className="text-sm text-muted">{amountInWords(invoice.total)}</p>

              {invoice.notes && (
                <div className="border-t border-line pt-3">
                  <p className="text-xs text-muted">Notes</p>
                  <p className="text-sm whitespace-pre-line">{invoice.notes}</p>
                </div>
              )}
            </div>
          </Card>

          {/* HSN Summary */}
          {invoice.isGst && hsn.length > 0 && (
            <Card>
              <CardHeader title="HSN summary" description="Required on the face of a GST invoice." />
              <Table>
                <thead>
                  <tr>
                    <Th>HSN / SAC</Th>
                    <Th numeric>Rate</Th>
                    <Th numeric>Taxable value</Th>
                    {invoice.isInterState
                      ? <Th numeric>IGST</Th>
                      : <><Th numeric>CGST</Th><Th numeric>SGST</Th></>
                    }
                  </tr>
                </thead>
                <tbody>
                  {hsn.map((row, i) => (
                    <tr key={i} className="hover:bg-canvas">
                      <Td>{row.hsnCode}</Td>
                      <Td numeric>{Number(row.gstRatePct)}%</Td>
                      <Td numeric>₹{formatINR(row.taxableValue)}</Td>
                      {invoice.isInterState
                        ? <Td numeric>₹{formatINR(row.igstAmt)}</Td>
                        : <><Td numeric>₹{formatINR(row.cgstAmt)}</Td><Td numeric>₹{formatINR(row.sgstAmt)}</Td></>
                      }
                    </tr>
                  ))}
                </tbody>
              </Table>
            </Card>
          )}
        </div>

        {/* Right column */}
        <div className="grid gap-4 content-start">
          {/* Record payment */}
          <Card id="record-payment" className="scroll-mt-20">
            <CardHeader
              title="Record a payment"
              description={
                due.greaterThan(0)
                  ? `₹${formatINR(due)} still due.`
                  : 'This invoice is settled.'
              }
            />
            <div className="p-4">
              {due.greaterThan(0) ? (
                <PaymentForm
                accounts={accounts}
                  action={recordPaymentAction}
                  targetId={id}
                  dueAmount={due.toFixed(2)}
                  today={today}
                />
              ) : (
                <p className="text-sm text-muted">Nothing left to collect.</p>
              )}
            </div>
          </Card>

          {/* Payments received */}
          <Card>
            <CardHeader title="Payments received" />
            <div className="divide-y divide-line">
              {invoice.allocations.length === 0 ? (
                <p className="px-4 py-3 text-sm text-muted">No payments yet.</p>
              ) : (
                invoice.allocations.map((alloc) => (
                  <div key={alloc.id} className="px-4 py-2 text-sm">
                    <span className="font-medium">₹{formatINR(alloc.amount)}</span>
                    <span className="text-muted ml-2">{alloc.payment.date.toLocaleDateString('en-IN')}</span>
                    <span className="text-muted ml-1">· {PAYMENT_MODE_LABEL[alloc.payment.mode]}</span>
                    {alloc.payment.reference && <span className="text-muted"> · {alloc.payment.reference}</span>}
                    {isOwner(role) && <Link href={`/payments/${alloc.paymentId}/edit?invoice=${id}`} className="ml-2 text-brand hover:underline">Edit</Link>}
                  </div>
                ))
              )}
            </div>
          </Card>

          {/* Cancel */}
          {isOwner(role) && (() => {
            const hasPayments = invoice.allocations.length > 0
            const cancelled = invoice.status === 'CANCELLED'
            // A walk-in invoice has no customer account to hold the released money as an advance
            const blocked = cancelled || (hasPayments && !invoice.partyId)
            const released = invoice.allocations
              .map((a) => `₹${formatINR(a.amount)} on ${a.payment.date.toLocaleDateString('en-IN')} (${PAYMENT_MODE_LABEL[a.payment.mode]})`)
              .join('; ')
            return (
              <Card className="p-4">
                <h3 className="mb-1 text-sm font-semibold">Cancel this invoice</h3>
                <p className="mb-3 text-xs text-muted">
                  {cancelled
                    ? 'This invoice has been cancelled.'
                    : hasPayments && !invoice.partyId
                    ? 'Not available for a walk-in invoice once a payment is recorded.'
                    : hasPayments
                    ? 'Returns its stock. Payments received stay with the customer as advances.'
                    : 'Marks the invoice as cancelled and returns its stock.'}
                </p>
                <ConfirmDeleteButton
                  action={deleteInvoiceAction}
                  hiddenFields={{ invoiceId: id }}
                  triggerLabel="Cancel invoice"
                  title="Cancel this invoice?"
                  description={
                    hasPayments
                      ? `Returns its stock and keeps the record for audit. These payments become advances on ${invoice.party?.name}'s account, to apply to other invoices: ${released}.`
                      : 'Marks the invoice as cancelled and returns its stock. The record is kept for audit.'
                  }
                  confirmLabel="Cancel invoice"
                  cancelLabel="Keep invoice"
                  disabled={blocked}
                />
              </Card>
            )
          })()}
        </div>
      </div>
    </div>
  )
}
