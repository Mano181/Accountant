import { notFound } from 'next/navigation'
import Link from 'next/link'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { accountOptions } from '@/lib/accounts'
import { partyOutstanding, partyStatement } from '@/lib/balances'
import { formatINR, money } from '@/lib/gst'
import { receivePartyPaymentAction, writeOffBadDebtAction } from '@/app/(app)/invoices/actions'
import { WriteOffForm } from '@/components/write-off-form'
import { isOwner } from '@/lib/roles'
import { PaymentForm } from '@/components/payment-form'
import { ShareDocumentButton } from '@/components/share-document-button'
import { whatsappLink } from '@/lib/whatsapp'
import { PageHeader, Card, CardHeader, Table, Th, Td, LinkButton } from '@/components/ui'
import type { Metadata } from 'next'
import { todayISTString } from '@/lib/dates'

export const metadata: Metadata = { title: 'Receivables — Accountant' }

export default async function ReceivableDetailPage(
  props: { params: Promise<{ id: string }> }
) {
  const { id } = await props.params
  const { business, role } = await requireBusiness()
  const accounts = await accountOptions(business.id)

  const party = await prisma.party.findFirst({
    where: { id, businessId: business.id },
  })
  if (!party) notFound()

  const [outstanding, statement] = await Promise.all([
    partyOutstanding(business.id),
    partyStatement(business.id, id),
  ])
  const due = outstanding.get(id) ?? money(0)
  const today = todayISTString()

  return (
    <div className="grid gap-6">
      <PageHeader
        title={party.name}
        description={`Outstanding: ₹${formatINR(due)}`}
        action={
          <div className="flex gap-2">
            <LinkButton href="/receivables" variant="secondary">Back</LinkButton>
            <ShareDocumentButton
              variant="secondary"
              label="Share statement"
              pdfUrl={`/api/parties/${id}/statement/pdf`}
              filename={`Statement-${party.name.replace(/[^A-Za-z0-9]+/g, '-')}.pdf`}
              title={`Statement for ${party.name}`}
              text={`Statement of account from ${business.name}. Balance: ₹${formatINR(due)}`}
              whatsappUrl={whatsappLink(party.phone, `Statement of account from ${business.name}. Balance: ₹${formatINR(due)}`)}
            />
            <LinkButton href={`/api/parties/${id}/statement/pdf`} target="_blank" prefetch={false} variant="secondary">
              Statement PDF
            </LinkButton>
          </div>
        }
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Card>
            <CardHeader title="Transaction history" />
            <Table>
              <thead>
                <tr>
                  <Th>Date</Th>
                  <Th>Type</Th>
                  <Th>Reference</Th>
                  <Th numeric>Debit (invoiced)</Th>
                  <Th numeric>Credit (received)</Th>
                  <Th numeric>Balance</Th>
                </tr>
              </thead>
              <tbody>
                {statement.opening.greaterThan(0) && (
                  <tr className="bg-canvas text-sm text-muted">
                    <Td>—</Td>
                    <Td>Opening balance</Td>
                    <Td>—</Td>
                    <Td numeric>₹{formatINR(statement.opening)}</Td>
                    <Td numeric>—</Td>
                    <Td numeric>₹{formatINR(statement.opening)}</Td>
                  </tr>
                )}
                {statement.rows.length === 0 && !statement.opening.greaterThan(0) && (
                  <tr>
                    <Td colSpan={6} className="text-center text-sm text-muted py-6">No transactions.</Td>
                  </tr>
                )}
                {statement.rows.map((row, i) => (
                  <tr key={i} className="hover:bg-canvas">
                    <Td>{row.date.toLocaleDateString('en-IN')}</Td>
                    <Td>{row.kind === 'INVOICE' ? 'Sale' : row.kind === 'CREDIT_NOTE' ? 'Credit note' : 'Payment in'}</Td>
                    <Td>
                      {row.kind === 'INVOICE' ? (
                        <Link href={`/invoices/${row.id}`} className="text-brand hover:underline">
                          {row.ref ?? '—'}
                        </Link>
                      ) : row.kind === 'CREDIT_NOTE' ? (
                        <Link href={`/credit-notes/${row.id}`} className="text-brand hover:underline">
                          {row.ref ?? '—'}
                        </Link>
                      ) : row.mode ? (
                        row.mode
                      ) : '—'}
                    </Td>
                    <Td numeric>{row.debit.greaterThan(0) ? `₹${formatINR(row.debit)}` : '—'}</Td>
                    <Td numeric>{row.credit.greaterThan(0) ? `₹${formatINR(row.credit)}` : '—'}</Td>
                    <Td numeric className={row.balance.greaterThan(0) ? 'text-danger' : 'text-positive'}>
                      ₹{formatINR(row.balance.abs())}
                      {row.balance.lessThan(0) ? ' Cr' : ''}
                    </Td>
                  </tr>
                ))}
                <tr className="font-medium bg-canvas">
                  <Td colSpan={5}>Closing balance</Td>
                  <Td numeric className={statement.closing.greaterThan(0) ? 'text-danger' : 'text-positive'}>
                    ₹{formatINR(statement.closing.abs())}
                    {statement.closing.lessThan(0) ? ' Cr' : ''}
                  </Td>
                </tr>
              </tbody>
            </Table>
          </Card>
        </div>

        <div>
          <Card>
            <CardHeader
              title="Receive payment"
              description="Settles the oldest invoices first."
            />
            <div className="p-4">
              {due.greaterThan(0) ? (
                <PaymentForm
                accounts={accounts}
                  action={receivePartyPaymentAction}
                  targetId={id}
                  dueAmount={due.toFixed(2)}
                  today={today}
                  idField="partyId"
                />
              ) : (
                <p className="text-sm text-muted">Nothing left to collect.</p>
              )}
            </div>
          </Card>

          {isOwner(role) && due.greaterThan(0) && (
            <Card className="mt-4">
              <CardHeader title="Write off a bad debt" description="For money you will never get. No money moves." />
              <div className="p-4">
                <WriteOffForm action={writeOffBadDebtAction} partyId={id} dueAmount={due.toFixed(2)} today={today} />
              </div>
            </Card>
          )}
        </div>
      </div>
    </div>
  )
}
