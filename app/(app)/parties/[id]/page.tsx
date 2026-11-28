import { notFound } from 'next/navigation'
import Link from 'next/link'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { partyStatement, supplierStatement } from '@/lib/balances'
import { formatINR } from '@/lib/gst'
import { updatePartyAction, deletePartyAction } from '../actions'
import { PartyForm } from '@/components/party-form'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import {
  PageHeader,
  Card,
  CardHeader,
  Table,
  Th,
  Td,
  FormError,
} from '@/components/ui'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Party — Accountant' }

export default async function PartyDetailPage(props: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }) {
  const { id } = await props.params
  const { error } = await props.searchParams
  const { business } = await requireBusiness()

  const party = await prisma.party.findFirst({
    where: { id, businessId: business.id },
    include: { _count: { select: { invoices: true } } },
  })
  if (!party) notFound()

  const invoiceCount = party._count.invoices
  const isSupplier = party.type === 'SUPPLIER'
  const isBoth = party.type === 'BOTH'
  const [custStatement, suppStatement] = await Promise.all([
    !isSupplier ? partyStatement(business.id, id) : Promise.resolve(null),
    isSupplier || isBoth ? supplierStatement(business.id, id) : Promise.resolve(null),
  ])
  const boundUpdateAction = updatePartyAction.bind(null, id)

  return (
    <div className="max-w-2xl grid gap-6">
      <PageHeader
        title={party.name}
        description={party.type === 'SUPPLIER' ? 'Supplier' : party.type === 'BOTH' ? 'Customer & Supplier' : `${invoiceCount} invoice(s)`}
      />

      {error === 'has-invoices' && (
        <FormError message="This party has invoices, so it cannot be deleted. Edit its details instead." />
      )}

      {/* Customer statement */}
      {custStatement && (
        <Card>
          <CardHeader
            title="Sales statement"
            description={`Balance due ₹${formatINR(custStatement.closing)}`}
          />
          <div className="p-4">
            {custStatement.rows.length === 0 && custStatement.opening.isZero() ? (
              <p className="text-sm text-muted">No transactions yet.</p>
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Date</Th>
                    <Th>Particulars</Th>
                    <Th numeric>Debit</Th>
                    <Th numeric>Credit</Th>
                    <Th numeric>Balance</Th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="hover:bg-canvas">
                    <Td>—</Td>
                    <Td>Opening balance</Td>
                    <Td numeric></Td>
                    <Td numeric></Td>
                    <Td numeric>₹{formatINR(custStatement.opening)}</Td>
                  </tr>
                  {custStatement.rows.map((row, i) => (
                    <tr key={i} className="hover:bg-canvas">
                      <Td>{row.date.toLocaleDateString('en-IN')}</Td>
                      <Td>
                        {row.kind === 'INVOICE' ? (
                          <>
                            Invoice{' '}
                            <Link href={`/invoices/${row.id}`} className="font-medium text-brand hover:underline">
                              {row.ref}
                            </Link>
                          </>
                        ) : row.kind === 'CREDIT_NOTE' ? (
                          <>
                            Credit note{' '}
                            <Link href={`/credit-notes/${row.id}`} className="font-medium text-brand hover:underline">
                              {row.ref}
                            </Link>
                          </>
                        ) : (
                          <>Payment ({row.mode?.toLowerCase()})</>
                        )}
                      </Td>
                      <Td numeric>{row.debit.greaterThan(0) ? `₹${formatINR(row.debit)}` : ''}</Td>
                      <Td numeric>{row.credit.greaterThan(0) ? `₹${formatINR(row.credit)}` : ''}</Td>
                      <Td numeric>₹{formatINR(row.balance)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </div>
        </Card>
      )}

      {/* Supplier statement */}
      {suppStatement && (
        <Card>
          <CardHeader
            title="Purchase statement"
            description={`Balance owed ₹${formatINR(suppStatement.closing)}`}
          />
          <div className="p-4">
            {suppStatement.rows.length === 0 && suppStatement.opening.isZero() ? (
              <p className="text-sm text-muted">No transactions yet.</p>
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Date</Th>
                    <Th>Particulars</Th>
                    <Th numeric>Debit</Th>
                    <Th numeric>Credit</Th>
                    <Th numeric>Balance</Th>
                  </tr>
                </thead>
                <tbody>
                  {suppStatement.opening.greaterThan(0) && (
                    <tr className="hover:bg-canvas">
                      <Td>—</Td>
                      <Td>Opening balance</Td>
                      <Td numeric></Td>
                      <Td numeric></Td>
                      <Td numeric>₹{formatINR(suppStatement.opening)}</Td>
                    </tr>
                  )}
                  {suppStatement.rows.map((row, i) => (
                    <tr key={i} className="hover:bg-canvas">
                      <Td>{row.date.toLocaleDateString('en-IN')}</Td>
                      <Td>
                        {row.kind === 'PURCHASE' ? (
                          <>
                            Purchase{' '}
                            <Link href={`/purchases/${row.id}`} className="font-medium text-brand hover:underline">
                              {row.ref}
                            </Link>
                          </>
                        ) : row.kind === 'DEBIT_NOTE' ? (
                          <>
                            Debit note{' '}
                            <Link href={`/debit-notes/${row.id}`} className="font-medium text-brand hover:underline">
                              {row.ref}
                            </Link>
                          </>
                        ) : (
                          <>Payment out ({row.mode?.toLowerCase()})</>
                        )}
                      </Td>
                      <Td numeric>{row.debit.greaterThan(0) ? `₹${formatINR(row.debit)}` : ''}</Td>
                      <Td numeric>{row.credit.greaterThan(0) ? `₹${formatINR(row.credit)}` : ''}</Td>
                      <Td numeric>₹{formatINR(row.balance)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </div>
        </Card>
      )}

      {/* Edit */}
      <Card className="p-6">
        <h2 className="mb-4 text-sm font-semibold">Edit party</h2>
        <PartyForm
          action={boundUpdateAction}
          submitLabel="Save changes"
          defaults={{
            type: party.type,
            name: party.name,
            phone: party.phone ?? '',
            email: party.email ?? '',
            gstin: party.gstin ?? '',
            stateCode: party.stateCode ?? '',
            billingAddress: party.billingAddress ?? '',
            openingBalance: String(party.openingBalance),
            priceLevel: party.priceLevel,
            creditLimit: party.creditLimit ? String(party.creditLimit) : '',
          }}
        />
      </Card>

      {/* Delete */}
      <Card className="p-6">
        <h2 className="mb-1 text-sm font-semibold">Delete this party</h2>
        <p className="mb-4 text-xs text-muted">
          {invoiceCount > 0
            ? 'Not available while invoices reference this party.'
            : 'This cannot be undone.'}
        </p>
        <ConfirmDeleteButton
          action={deletePartyAction}
          hiddenFields={{ partyId: id }}
          triggerLabel="Delete party"
          title="Delete this party?"
          description="Permanently removes the party. This cannot be undone."
          confirmLabel="Delete party"
          cancelLabel="Keep party"
          disabled={invoiceCount > 0}
        />
      </Card>
    </div>
  )
}
