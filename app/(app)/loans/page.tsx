import Link from 'next/link'
import Decimal from 'decimal.js'
import { requireOwnerBusiness } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { money, formatRupees } from '@/lib/gst'
import { PageHeader, LinkButton, Card, Table, Th, Td, EmptyState, Badge, PaginationBar } from '@/components/ui'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Loans — Accountant' }

const PAGE_SIZE = 50

export default async function LoansPage(props: { searchParams: Promise<{ page?: string }> }) {
  const { page: pageStr } = await props.searchParams
  const page = Math.max(1, parseInt(pageStr ?? '1', 10) || 1)
  const { business } = await requireOwnerBusiness()

  const [loans, total] = await Promise.all([
    prisma.loan.findMany({
      where: { businessId: business.id },
      orderBy: [{ disbursalDate: 'desc' }, { createdAt: 'desc' }],
      include: { payments: { select: { amount: true } } },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    prisma.loan.count({ where: { businessId: business.id } }),
  ])

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Loans"
        description="Bank and personal loans. Track EMIs and outstanding balance."
        action={<LinkButton href="/loans/new">New loan</LinkButton>}
      />

      <Card>
        {loans.length === 0 ? (
          <EmptyState
            title="No loans yet"
            description="Add a loan to track its repayments and outstanding balance."
            action={<LinkButton href="/loans/new">New loan</LinkButton>}
          />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Loan No.</Th>
                <Th>Lender</Th>
                <Th>Disbursal date</Th>
                <Th numeric>Principal</Th>
                <Th numeric>Paid</Th>
                <Th numeric>Outstanding</Th>
                <Th>Status</Th>
              </tr>
            </thead>
            <tbody>
              {loans.map((loan) => {
                const paid = loan.payments.reduce(
                  (acc, p) => acc.plus(money(p.amount)),
                  new Decimal(0),
                )
                const outstanding = money(loan.principalAmt).minus(paid)
                return (
                  <tr key={loan.id} className="hover:bg-canvas">
                    <Td>
                      <Link href={`/loans/${loan.id}`} className="font-medium text-brand hover:underline">
                        {loan.number}
                      </Link>
                    </Td>
                    <Td>{loan.lenderName}</Td>
                    <Td>{loan.disbursalDate.toLocaleDateString('en-IN')}</Td>
                    <Td numeric>{formatRupees(loan.principalAmt)}</Td>
                    <Td numeric>{formatRupees(paid)}</Td>
                    <Td numeric className={outstanding.greaterThan(0) ? 'text-danger' : ''}>
                      {formatRupees(outstanding)}
                    </Td>
                    <Td>
                      <Badge tone={loan.status === 'ACTIVE' ? 'warning' : 'positive'}>
                        {loan.status === 'ACTIVE' ? 'Active' : 'Closed'}
                      </Badge>
                    </Td>
                  </tr>
                )
              })}
            </tbody>
          </Table>
        )}
        <PaginationBar page={page} pageSize={PAGE_SIZE} total={total} basePath="/loans" />
      </Card>
    </div>
  )
}
