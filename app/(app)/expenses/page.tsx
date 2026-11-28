import Link from 'next/link'
import { requireOwnerBusiness } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { formatINR, money } from '@/lib/gst'
import { PAYMENT_MODE_LABEL } from '@/lib/invoice-display'
import { PageHeader, Card, Table, Th, Td, LinkButton, EmptyState, PaginationBar } from '@/components/ui'
import { SearchBar } from '@/components/search-bar'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Expenses — Accountant' }

const PAGE_SIZE = 50

export default async function ExpensesPage(
  props: { searchParams: Promise<{ page?: string; q?: string }> }
) {
  const { page: pageStr, q } = await props.searchParams
  const page = Math.max(1, parseInt(pageStr ?? '1', 10) || 1)
  const { business } = await requireOwnerBusiness()

  const now = new Date()
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
  const monthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))

  const monthLabel = now.toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })

  const where = {
    businessId: business.id,
    ...(q ? {
      OR: [
        { category: { contains: q, mode: 'insensitive' as const } },
        { note: { contains: q, mode: 'insensitive' as const } },
      ],
    } : {}),
  }

  const [expenses, total] = await Promise.all([
    prisma.expense.findMany({
      where,
      orderBy: { date: 'desc' },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    prisma.expense.count({ where }),
  ])

  const monthlyTotal = await prisma.expense.aggregate({
    where: {
      businessId: business.id,
      date: { gte: monthStart, lt: monthEnd },
    },
    _sum: { amount: true },
  })

  const spent = money(monthlyTotal._sum.amount ?? 0)

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Expenses"
        description={`Spent in ${monthLabel}: ₹${formatINR(spent)}`}
        action={<LinkButton href="/expenses/new">Add expense</LinkButton>}
      />

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex-1">
          <SearchBar placeholder="Search by category or note…" />
        </div>
        <LinkButton
          href={`/api/expenses/csv?${new URLSearchParams({ ...(q ? { q } : {}) }).toString()}`}
          variant="secondary"
          size="sm"
        >
          Export CSV
        </LinkButton>
      </div>

      <Card>
        {expenses.length === 0 ? (
          <EmptyState
            title="No expenses yet"
            description="Record rent, salaries, bills and other spending here."
            action={<LinkButton href="/expenses/new">Add your first expense</LinkButton>}
          />
        ) : (
          <>
            {/* Desktop table */}
            <div className="hidden md:block">
              <Table>
                <thead>
                  <tr>
                    <Th>Date</Th>
                    <Th>Category</Th>
                    <Th>Paid by</Th>
                    <Th>Note</Th>
                    <Th numeric>Amount</Th>
                    <Th />
                  </tr>
                </thead>
                <tbody>
                  {expenses.map((exp) => (
                    <tr key={exp.id} className="hover:bg-canvas">
                      <Td>{exp.date.toLocaleDateString('en-IN')}</Td>
                      <Td>{exp.category}</Td>
                      <Td>{PAYMENT_MODE_LABEL[exp.mode]}</Td>
                      <Td>{exp.note ?? '—'}</Td>
                      <Td numeric>₹{formatINR(exp.amount)}</Td>
                      <Td>
                        <LinkButton href={`/expenses/${exp.id}/edit`} variant="secondary" size="sm">Edit</LinkButton>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
            {/* Mobile cards */}
            <div className="md:hidden divide-y divide-line">
              {expenses.map((exp) => (
                <Link key={exp.id} href={`/expenses/${exp.id}/edit`} className="block px-4 py-3 hover:bg-canvas">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-medium text-ink">{exp.category}</span>
                    <span className="text-xs text-muted">{exp.date.toLocaleDateString('en-IN')}</span>
                  </div>
                  <div className="mt-0.5 text-sm text-muted">
                    {PAYMENT_MODE_LABEL[exp.mode]}{exp.note ? ` · ${exp.note}` : ''}
                  </div>
                  <div className="mt-1 text-sm font-semibold">₹{formatINR(exp.amount)}</div>
                </Link>
              ))}
            </div>
          </>
        )}
        <PaginationBar page={page} pageSize={PAGE_SIZE} total={total} basePath="/expenses" extraParams={q ? { q } : undefined} />
      </Card>
    </div>
  )
}
