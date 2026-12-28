import { notFound } from 'next/navigation'
import Decimal from 'decimal.js'
import { requireOwnerBusiness } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { money, formatRupees } from '@/lib/gst'
import { recordLoanPaymentAction, closeLoanAction, deleteLoanAction } from '../actions'
import { LoanPaymentForm } from '@/components/loan-form'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import {
  PageHeader, Card, CardHeader, Table, Th, Td, Badge, LinkButton, Button,
} from '@/components/ui'
import type { Metadata } from 'next'
import { todayISTString } from '@/lib/dates'

export const metadata: Metadata = { title: 'Loan — Accountant' }

const PAYMENT_TYPE_LABEL: Record<string, string> = {
  EMI: 'EMI',
  INTEREST: 'Interest only',
  PRINCIPAL: 'Principal only',
  OTHER: 'Other',
}

const PAYMENT_MODE_LABEL: Record<string, string> = {
  CASH: 'Cash',
  BANK: 'Bank transfer',
  UPI: 'UPI',
  CHEQUE: 'Cheque',
  OTHER: 'Other',
}

export default async function LoanDetailPage(
  props: { params: Promise<{ id: string }> },
) {
  const { id } = await props.params
  const { business } = await requireOwnerBusiness()

  const loan = await prisma.loan.findFirst({
    where: { id, businessId: business.id },
    include: { payments: { orderBy: { date: 'desc' } } },
  })
  if (!loan) notFound()

  const totalPaid = loan.payments.reduce(
    (acc, p) => acc.plus(money(p.amount)),
    new Decimal(0),
  )
  const outstanding = money(loan.principalAmt).minus(totalPaid)
  const today = todayISTString()

  return (
    <div className="grid gap-6">
      <PageHeader
        title={loan.number}
        description={`${loan.lenderName} · disbursed ${loan.disbursalDate.toLocaleDateString('en-IN')}`}
        action={<LinkButton href="/loans" variant="secondary">Back</LinkButton>}
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 grid gap-4">
          <Card>
            <CardHeader
              title="Loan details"
              action={
                <Badge tone={loan.status === 'ACTIVE' ? 'warning' : 'positive'}>
                  {loan.status === 'ACTIVE' ? 'Active' : 'Closed'}
                </Badge>
              }
            />
            <div className="p-4 grid grid-cols-2 gap-4 text-sm">
              <div>
                <p className="text-xs text-muted">Lender</p>
                <p className="font-medium">{loan.lenderName}</p>
              </div>
              <div>
                <p className="text-xs text-muted">Principal</p>
                <p className="font-medium">{formatRupees(loan.principalAmt)}</p>
              </div>
              <div>
                <p className="text-xs text-muted">Interest rate</p>
                <p>{Number(loan.interestRate)}% per year</p>
              </div>
              <div>
                <p className="text-xs text-muted">EMI amount</p>
                <p>{loan.emiAmt ? formatRupees(loan.emiAmt) : '—'}</p>
              </div>
              <div>
                <p className="text-xs text-muted">Disbursal date</p>
                <p>{loan.disbursalDate.toLocaleDateString('en-IN')}</p>
              </div>
              <div>
                <p className="text-xs text-muted">Maturity date</p>
                <p>{loan.maturityDate ? loan.maturityDate.toLocaleDateString('en-IN') : '—'}</p>
              </div>
              <div>
                <p className="text-xs text-muted">Total paid</p>
                <p className="font-medium text-positive">{formatRupees(totalPaid)}</p>
              </div>
              <div>
                <p className="text-xs text-muted">Outstanding</p>
                <p className={`font-semibold ${outstanding.greaterThan(0) ? 'text-danger' : 'text-positive'}`}>
                  {formatRupees(outstanding)}
                </p>
              </div>
            </div>
            {loan.notes && (
              <div className="px-4 pb-4 border-t border-line pt-3">
                <p className="text-xs text-muted">Notes</p>
                <p className="text-sm whitespace-pre-line">{loan.notes}</p>
              </div>
            )}
          </Card>

          <Card>
            <CardHeader title="Payment history" />
            {loan.payments.length === 0 ? (
              <p className="px-4 py-3 text-sm text-muted">No payments recorded yet.</p>
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Date</Th>
                    <Th>Type</Th>
                    <Th>Mode</Th>
                    <Th numeric>Amount</Th>
                    <Th>Note</Th>
                  </tr>
                </thead>
                <tbody>
                  {loan.payments.map((pay) => (
                    <tr key={pay.id} className="hover:bg-canvas">
                      <Td>{pay.date.toLocaleDateString('en-IN')}</Td>
                      <Td>{PAYMENT_TYPE_LABEL[pay.type] ?? pay.type}</Td>
                      <Td>{PAYMENT_MODE_LABEL[pay.mode] ?? pay.mode}</Td>
                      <Td numeric>{formatRupees(pay.amount)}</Td>
                      <Td>{pay.note ?? '—'}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        </div>

        <div className="grid gap-4 content-start">
          {loan.status === 'ACTIVE' && (
            <Card>
              <CardHeader title="Record a payment" />
              <div className="p-4">
                <LoanPaymentForm action={recordLoanPaymentAction} loanId={id} today={today} />
              </div>
            </Card>
          )}

          {loan.status === 'ACTIVE' && (
            <Card className="p-4">
              <h3 className="mb-1 text-sm font-semibold">Mark as closed</h3>
              <p className="mb-3 text-xs text-muted">Marks the loan as fully repaid.</p>
              <form action={closeLoanAction}>
                <input type="hidden" name="loanId" value={id} />
                <Button type="submit" variant="secondary" size="sm">Close loan</Button>
              </form>
            </Card>
          )}

          <Card className="p-4">
            <h3 className="mb-1 text-sm font-semibold">Delete this loan</h3>
            <p className="mb-3 text-xs text-muted">Permanently removes the loan and all its payments.</p>
            <ConfirmDeleteButton
              action={deleteLoanAction}
              hiddenFields={{ loanId: id }}
              triggerLabel="Delete loan"
              title="Delete this loan?"
              description="Permanently removes the loan and all its payment records. This cannot be undone."
              confirmLabel="Delete loan"
              cancelLabel="Keep loan"
            />
          </Card>
        </div>
      </div>
    </div>
  )
}
