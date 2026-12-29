import { notFound } from 'next/navigation'
import Link from 'next/link'
import { requireBusiness } from '@/lib/tenant'
import { isOwner } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { partyStatement, supplierStatement } from '@/lib/balances'
import { formatRupees } from '@/lib/gst'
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
  LinkButton,
} from '@/components/ui'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Party — Accountant' }

export default async function PartyDetailPage(props: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }) {
  const { id } = await props.params
  const { error } = await props.searchParams
  const { business, role } = await requireBusiness()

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
    <div className="grid max-w-3xl gap-6">
      <PageHeader
        title={party.name}
        description={
          <>
            {isSupplier ? 'Supplier' : isBoth ? 'Customer and supplier' : 'Customer'}
            {party.phone && <> · <a href={`tel:${party.phone}`} className="text-brand hover:underline">{party.phone}</a></>}
            {party.gstin && <> · GSTIN {party.gstin}</>}
          </>
        }
        action={
          <div className="flex flex-wrap gap-2">
            <LinkButton href="#edit" variant="secondary">Edit</LinkButton>
            {!isSupplier && <LinkButton href={`/receivables/${id}`} variant="secondary">Dues and statement</LinkButton>}
            {isSupplier ? (
              <>
                <LinkButton href={`/payment-outs/new?party=${id}`} variant="secondary">Money out</LinkButton>
                <LinkButton href={`/purchases/new?party=${id}`}>New purchase</LinkButton>
              </>
            ) : (
              <>
                <LinkButton href={`/payments/new?party=${id}`} variant="secondary">Money in</LinkButton>
                <LinkButton href={`/invoices/new?party=${id}`}>New invoice</LinkButton>
              </>
            )}
          </div>
        }
      />

      {error === 'has-invoices' && (
        <FormError message="This party has invoices, so it cannot be deleted. Edit its details instead." />
      )}

      {/* Customer statement */}
      {custStatement && (
        <Card>
          <CardHeader
            title="Sales statement"
            description={`Balance due ${formatRupees(custStatement.closing)}`}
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
                    <Td numeric>{formatRupees(custStatement.opening)}</Td>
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
                      <Td numeric>{row.debit.greaterThan(0) ? formatRupees(row.debit) : ''}</Td>
                      <Td numeric>{row.credit.greaterThan(0) ? formatRupees(row.credit) : ''}</Td>
                      <Td numeric>{formatRupees(row.balance)}</Td>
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
            description={`Balance owed ${formatRupees(suppStatement.closing)}`}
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
                      <Td numeric>{formatRupees(suppStatement.opening)}</Td>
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
                      <Td numeric>{row.debit.greaterThan(0) ? formatRupees(row.debit) : ''}</Td>
                      <Td numeric>{row.credit.greaterThan(0) ? formatRupees(row.credit) : ''}</Td>
                      <Td numeric>{formatRupees(row.balance)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </div>
        </Card>
      )}

      {/* Edit */}
      <Card id="edit" className="scroll-mt-20 p-6">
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
      {isOwner(role) && (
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
      )}
    </div>
  )
}
