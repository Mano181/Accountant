import { accountOptions } from '@/lib/accounts'
import { loadInvoiceDetail, loadPurchaseDetail } from '@/lib/detail-loaders'
import { formatINR, money } from '@/lib/gst'
import { todayISTString } from '@/lib/dates'
import { recordPaymentAction } from '@/app/(app)/invoices/actions'
import { recordPurchasePaymentAction } from '@/app/(app)/purchases/actions'
import { PaymentForm } from './payment-form'
import { PreviewSheet } from './preview-sheet'
import { LinkButton, StatusBadge } from './ui'

/**
 * The drawer behind `?preview=<id>` on the invoice and purchase lists. Loaded on the server
 * with the same business-scoped query as the detail page; an id that isn't this business's
 * renders nothing.
 */
export async function DocumentPreview({ kind, businessId, id }: { kind: 'invoice' | 'purchase'; businessId: string; id: string }) {
  const doc = kind === 'invoice' ? await loadInvoiceDetail(businessId, id) : await loadPurchaseDetail(businessId, id)
  if (!doc) return null

  const isInvoice = kind === 'invoice'
  const number = 'number' in doc ? doc.number : doc.billNo
  const partyName = doc.party?.name ?? 'Walk-in Customer'
  const due = money(doc.total).minus(money(doc.amountPaid))
  const payable = due.greaterThan(0) && doc.status !== 'CANCELLED'
  const fullPage = `/${isInvoice ? 'invoices' : 'purchases'}/${id}`
  const accounts = payable ? await accountOptions(businessId) : []

  return (
    <PreviewSheet title={isInvoice ? number : `Bill ${number}`} description={`${partyName} · ${doc.date.toLocaleDateString('en-IN')}`}>
      <div className="grid gap-4 text-sm">
        <div className="flex items-center justify-between gap-2">
          <StatusBadge status={doc.status} />
          <span className={due.greaterThan(0) && doc.status !== 'CANCELLED' ? 'font-medium text-danger' : 'text-muted'}>
            {due.greaterThan(0) && doc.status !== 'CANCELLED'
              ? `₹${formatINR(due)} ${isInvoice ? 'due' : 'owed'}`
              : doc.status === 'CANCELLED' ? 'Cancelled' : 'Settled'}
          </span>
        </div>

        <ul className="divide-y divide-line rounded-md border border-line">
          {doc.lines.map((l) => (
            <li key={l.id} className="flex items-start justify-between gap-3 px-3 py-2">
              <span>
                {l.description}
                <span className="block text-xs text-muted">{Number(l.qty)} {l.unit} × ₹{formatINR(l.rate)}</span>
              </span>
              <span className="money shrink-0">₹{formatINR(l.lineTotal)}</span>
            </li>
          ))}
        </ul>

        <div className="grid gap-1">
          <div className="flex justify-between font-semibold">
            <span>Total</span>
            <span className="money">₹{formatINR(doc.total)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted">{isInvoice ? 'Received' : 'Paid'}</span>
            <span className="money">₹{formatINR(doc.amountPaid)}</span>
          </div>
        </div>

        {payable && (
          <div className="border-t border-line pt-4">
            <h3 className="mb-3 text-sm font-semibold">Record a payment</h3>
            <PaymentForm
              accounts={accounts}
              action={isInvoice ? recordPaymentAction : recordPurchasePaymentAction}
              targetId={id}
              dueAmount={due.toFixed(2)}
              today={todayISTString()}
              idField={isInvoice ? 'invoiceId' : 'purchaseId'}
              amountLabel={isInvoice ? undefined : 'Amount paid'}
            />
          </div>
        )}

        <LinkButton href={fullPage} variant="secondary">Open full page</LinkButton>
      </div>
    </PreviewSheet>
  )
}
