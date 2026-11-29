import { requireOwnerBusiness } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { formatINR } from '@/lib/gst'
import { Suspense } from 'react'
import { PageHeader, Card, CardHeader, Table, Th, Td, Badge, Button, EmptyState, PaginationBar } from '@/components/ui'
import { SearchBar } from '@/components/search-bar'
import { chequeStatusAction, issuedChequeClearedAction } from './actions'
import { deletePurchasePaymentAction } from '@/app/(app)/payment-outs/actions'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Cheques — Accountant' }

function Act({ id, status, label, variant = 'secondary' }: { id: string; status: string; label: string; variant?: 'secondary' | 'ghost' }) {
  return (
    <form action={chequeStatusAction}>
      <input type="hidden" name="paymentId" value={id} />
      <input type="hidden" name="status" value={status} />
      <Button type="submit" variant={variant} size="sm">{label}</Button>
    </form>
  )
}

const PAGE_SIZE = 20

export default async function ChequesPage(
  props: { searchParams: Promise<{ q?: string; page?: string }> }
) {
  const { q, page: pageStr } = await props.searchParams
  const page = Math.max(1, parseInt(pageStr ?? '1', 10) || 1)
  const { business } = await requireOwnerBusiness()

  const clearedWhere = {
    businessId: business.id,
    mode: 'CHEQUE' as const,
    chequeStatus: 'CLEARED' as const,
    ...(q ? {
      OR: [
        { party: { name: { contains: q, mode: 'insensitive' as const } } },
        { reference: { contains: q, mode: 'insensitive' as const } },
      ],
    } : {}),
  }

  const issued = await prisma.purchasePayment.findMany({
    where: { businessId: business.id, mode: 'CHEQUE', chequeStatus: 'ISSUED' },
    include: { party: { select: { name: true } } },
    orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
  })

  const [waiting, cleared, clearedCount] = await Promise.all([
    prisma.payment.findMany({
      where: { businessId: business.id, mode: 'CHEQUE', chequeStatus: { in: ['RECEIVED', 'DEPOSITED'] } },
      include: { party: { select: { name: true } } },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    }),
    prisma.payment.findMany({
      where: clearedWhere,
      include: { party: { select: { name: true } } },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    prisma.payment.count({ where: clearedWhere }),
  ])

  return (
    <div className="grid max-w-4xl gap-6">
      <PageHeader
        title="Cheques"
        description="A cheque counts as money in the bank only once it clears. If one bounces, the invoice it paid becomes due again."
      />

      {issued.length > 0 && (
        <Card>
          <CardHeader title="Cheques you issued" description="The supplier's bill is settled, but the money stays in your bank until they bank the cheque." />
          <Table>
            <thead>
              <tr>
                <Th>Issued</Th><Th>To</Th><Th>Cheque no.</Th><Th numeric>Amount</Th><Th><span className="sr-only">Actions</span></Th>
              </tr>
            </thead>
            <tbody>
              {issued.map((c) => (
                <tr key={c.id} className="hover:bg-canvas">
                  <Td>{c.date.toLocaleDateString('en-IN', { timeZone: 'UTC' })}</Td>
                  <Td>{c.party.name}</Td>
                  <Td>{c.reference ?? '—'}</Td>
                  <Td numeric>₹{formatINR(c.amount)}</Td>
                  <Td>
                    <div className="flex flex-wrap gap-2">
                      <form action={issuedChequeClearedAction}>
                        <input type="hidden" name="paymentId" value={c.id} />
                        <Button type="submit" variant="secondary" size="sm">Mark cleared</Button>
                      </form>
                      <ConfirmDeleteButton
                        action={deletePurchasePaymentAction}
                        hiddenFields={{ id: c.id }}
                        triggerLabel="Cancel cheque"
                        triggerVariant="ghost"
                        title="Cancel this cheque?"
                        description="The payment is removed and the bill it settled is due again."
                        confirmLabel="Cancel cheque"
                      />
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}

      <Card>
        <CardHeader title="Waiting to clear" />
        {waiting.length === 0 ? (
          <EmptyState title="No cheques waiting" description="Cheques you receive appear here until they clear." />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Received</Th>
                <Th>From</Th>
                <Th>Cheque no.</Th>
                <Th numeric>Amount</Th>
                <Th>Status</Th>
                <Th><span className="sr-only">Actions</span></Th>
              </tr>
            </thead>
            <tbody>
              {waiting.map((c) => (
                <tr key={c.id} className="hover:bg-canvas">
                  <Td>{c.date.toLocaleDateString('en-IN', { timeZone: 'UTC' })}</Td>
                  <Td>{c.party?.name ?? 'Walk-in customer'}</Td>
                  <Td>{c.reference ?? '—'}</Td>
                  <Td numeric>₹{formatINR(c.amount)}</Td>
                  <Td><Badge tone={c.chequeStatus === 'DEPOSITED' ? 'brand' : 'warning'}>{c.chequeStatus === 'DEPOSITED' ? 'Deposited' : 'In hand'}</Badge></Td>
                  <Td>
                    <div className="flex flex-wrap gap-2">
                      {c.chequeStatus === 'RECEIVED' && <Act id={c.id} status="DEPOSITED" label="Mark deposited" />}
                      <Act id={c.id} status="CLEARED" label="Mark cleared" />
                      <Act id={c.id} status="BOUNCED" label="Bounced" variant="ghost" />
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      {(clearedCount > 0 || q) && (
        <>
          <Suspense>
            <SearchBar placeholder="Search cleared cheques by customer or cheque no.…" />
          </Suspense>
          <Card>
            <CardHeader title="Cleared cheques" />
            {cleared.length === 0 ? (
              <EmptyState title="No cleared cheques match your search." />
            ) : (
              <Table>
                <tbody>
                  {cleared.map((c) => (
                    <tr key={c.id} className="hover:bg-canvas text-muted">
                      <Td>{c.date.toLocaleDateString('en-IN', { timeZone: 'UTC' })}</Td>
                      <Td>{c.party?.name ?? 'Walk-in customer'}</Td>
                      <Td>{c.reference ?? '—'}</Td>
                      <Td numeric>₹{formatINR(c.amount)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
            <PaginationBar page={page} pageSize={PAGE_SIZE} total={clearedCount} basePath="/cheques" extraParams={q ? { q } : undefined} />
          </Card>
        </>
      )}
    </div>
  )
}
