import { requireOwnerBusiness } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { formatINR } from '@/lib/gst'
import { PageHeader, Card, CardHeader, Table, Th, Td, Badge, Button, EmptyState } from '@/components/ui'
import { chequeStatusAction } from './actions'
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

export default async function ChequesPage() {
  const { business } = await requireOwnerBusiness()

  const [waiting, cleared] = await Promise.all([
    prisma.payment.findMany({
      where: { businessId: business.id, mode: 'CHEQUE', chequeStatus: { in: ['RECEIVED', 'DEPOSITED'] } },
      include: { party: { select: { name: true } } },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    }),
    prisma.payment.findMany({
      where: { businessId: business.id, mode: 'CHEQUE', chequeStatus: 'CLEARED' },
      include: { party: { select: { name: true } } },
      orderBy: [{ date: 'desc' }],
      take: 15,
    }),
  ])

  return (
    <div className="grid max-w-4xl gap-6">
      <PageHeader
        title="Cheques"
        description="A cheque counts as money in the bank only once it clears. If one bounces, the invoice it paid becomes due again."
      />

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

      {cleared.length > 0 && (
        <Card>
          <CardHeader title="Recently cleared" />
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
        </Card>
      )}
    </div>
  )
}
