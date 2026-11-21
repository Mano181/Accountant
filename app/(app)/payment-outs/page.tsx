import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { formatINR, money } from '@/lib/gst'
import { PageHeader, Card, Table, Th, Td, LinkButton, Badge, EmptyState, PaginationBar } from '@/components/ui'
import { SearchBar } from '@/components/search-bar'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Payments Out — Accountant' }

const MODE_LABEL: Record<string, string> = {
  CASH: 'Cash', UPI: 'UPI', BANK: 'Bank', CHEQUE: 'Cheque', OTHER: 'Other',
}

const PAGE_SIZE = 50

export default async function PaymentOutsPage(
  props: { searchParams: Promise<{ page?: string; q?: string }> }
) {
  const { page: pageStr, q } = await props.searchParams
  const page = Math.max(1, parseInt(pageStr ?? '1', 10) || 1)
  const { business } = await requireBusiness()

  const where = {
    businessId: business.id,
    ...(q ? {
      OR: [
        { party: { name: { contains: q, mode: 'insensitive' as const } } },
        { reference: { contains: q, mode: 'insensitive' as const } },
      ],
    } : {}),
  }

  const [payments, count] = await Promise.all([
    prisma.purchasePayment.findMany({
      where,
      orderBy: { date: 'desc' },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true,
        date: true,
        amount: true,
        mode: true,
        reference: true,
        party: { select: { name: true } },
        allocations: {
          select: {
            amount: true,
            purchase: { select: { billNo: true } },
          },
        },
      },
    }),
    prisma.purchasePayment.count({ where }),
  ])

  const total = payments.reduce((s, p) => s + Number(p.amount), 0)

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Payments Out"
        description={`${count} records · ₹${formatINR(total)} this page`}
        action={<LinkButton href="/payment-outs/new">Record payment</LinkButton>}
      />

      <SearchBar placeholder="Search by supplier or reference…" />

      <Card>
        {payments.length === 0 ? (
          <EmptyState
            title="No payments recorded yet"
            description="Record a payment to a supplier and it will appear here."
            action={<LinkButton href="/payment-outs/new">Record payment</LinkButton>}
          />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Date</Th>
                <Th>Party</Th>
                <Th>Mode</Th>
                <Th>Reference</Th>
                <Th>Allocated to</Th>
                <Th numeric>Amount</Th>
              </tr>
            </thead>
            <tbody>
              {payments.map((p) => {
                const allocated = p.allocations.reduce((s, a) => s + Number(a.amount), 0)
                const unallocated = money(p.amount).minus(money(allocated))
                const billNos = p.allocations.map((a) => a.purchase.billNo).join(', ')

                return (
                  <tr key={p.id} className="hover:bg-canvas">
                    <Td>{p.date.toLocaleDateString('en-IN')}</Td>
                    <Td>{p.party.name}</Td>
                    <Td>{MODE_LABEL[p.mode] ?? p.mode}</Td>
                    <Td>{p.reference ?? '—'}</Td>
                    <Td>
                      {billNos || (
                        <Badge tone="warning">Advance</Badge>
                      )}
                      {unallocated.greaterThan(0) && billNos && (
                        <span className="ml-1 text-xs text-muted">
                          +₹{formatINR(unallocated)} unallocated
                        </span>
                      )}
                    </Td>
                    <Td numeric>₹{formatINR(p.amount)}</Td>
                  </tr>
                )
              })}
            </tbody>
          </Table>
        )}
        <PaginationBar page={page} pageSize={PAGE_SIZE} total={count} basePath="/payment-outs" extraParams={q ? { q } : undefined} />
      </Card>
    </div>
  )
}
