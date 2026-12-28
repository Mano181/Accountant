import Link from 'next/link'
import { formatRupees, money } from '@/lib/gst'
import { ConfirmDeleteButton } from './confirm-delete-button'
import { PaymentEditForm } from './payment-edit-form'
import { Card, CardHeader, LinkButton, PageHeader } from './ui'

type FormProps = React.ComponentProps<typeof PaymentEditForm>

interface Props extends FormProps {
  paymentId: string
  partyName: string
  backHref: string
  /** Bills this payment settles. */
  bills: { href: string; number: string; amount: string }[]
  /** Why it can't be changed (locked books, a bad debt written off); hides the form. */
  blocked?: string
  deleteBlocked: boolean
  deleteAction: (formData: FormData) => Promise<void>
}

/** The edit page of a customer or supplier payment (owner only). */
export function PaymentEditView({ paymentId, partyName, backHref, bills, blocked, deleteBlocked, deleteAction, ...form }: Props) {
  const isIn = form.direction === 'in'
  const billWord = isIn ? 'invoice' : 'bill'
  const settled = bills.reduce((s, b) => s.plus(b.amount), money(0))
  const advance = money(form.defaults.amount).minus(settled)
  return (
    <div className="grid max-w-2xl gap-6">
      <PageHeader
        title="Edit payment"
        description={`${formatRupees(form.defaults.amount)} ${isIn ? 'from' : 'to'} ${partyName}`}
        action={<LinkButton href={backHref} variant="secondary">Back</LinkButton>}
      />

      <Card className="p-4">
        {blocked ? <p className="text-sm text-muted">{blocked}</p> : <PaymentEditForm {...form} />}
      </Card>

      <Card>
        <CardHeader
          title={isIn ? 'Invoices it paid' : 'Bills it paid'}
          description={blocked ? undefined : `A smaller amount makes the last ${billWord} due again. Extra goes to these ${billWord}s first, then stays as an advance.`}
        />
        <ul className="divide-y divide-line">
          {bills.map((b) => (
            <li key={b.href} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
              <Link href={b.href} className="font-medium text-brand hover:underline">{b.number}</Link>
              <span className="money">{formatRupees(b.amount)}</span>
            </li>
          ))}
          {(advance.greaterThan(0) || bills.length === 0) && (
            <li className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
              <span className="text-muted">Advance, not used on {isIn ? 'an invoice' : 'a bill'}</span>
              <span className="money">{formatRupees(advance)}</span>
            </li>
          )}
        </ul>
      </Card>

      {!deleteBlocked && (
        <Card className="p-4">
          <h2 className="text-sm font-semibold">Delete this payment</h2>
          <p className="mb-3 mt-0.5 text-xs text-muted">For one entered by mistake, or for the wrong {isIn ? 'customer' : 'supplier'}.</p>
          <ConfirmDeleteButton
            action={deleteAction}
            hiddenFields={{ id: paymentId }}
            triggerLabel="Delete payment"
            title="Delete this payment?"
            description={bills.length > 0 ? `The ${billWord}s it paid become due again. This can't be undone.` : "This can't be undone."}
            confirmLabel="Delete payment"
            cancelLabel="Keep payment"
          />
        </Card>
      )}
    </div>
  )
}
