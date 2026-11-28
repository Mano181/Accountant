import Link from 'next/link'
import { requireBusiness } from '@/lib/tenant'
import { isOwner } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { totalReceivable, totalPayable, totalLoanOutstanding } from '@/lib/balances'
import { formatINR, money } from '@/lib/gst'
import { STATUS_LABEL, STATUS_TONE } from '@/lib/invoice-display'
import { PageHeader, Card, CardHeader, Table, Th, Td, Badge, LinkButton, EmptyState } from '@/components/ui'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Dashboard — Accountant' }

export default async function DashboardPage() {
  const { business, role } = await requireBusiness()

  const now = new Date()
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
  const monthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
  const monthLabel = now.toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })

  const [
    salesAgg,
    invoiceCount,
    expensesAgg,
    receivable,
    payable,
    loanOutstanding,
    partyCount,
    itemCount,
    recentInvoices,
    stockValueResult,
    lowStockItems,
    negativeStockCount,
    revenueTrend,
  ] = await Promise.all([
    prisma.invoice.aggregate({
      where: { businessId: business.id, date: { gte: monthStart, lt: monthEnd }, status: { not: 'CANCELLED' } },
      _sum: { total: true },
    }),
    prisma.invoice.count({
      where: { businessId: business.id, date: { gte: monthStart, lt: monthEnd }, status: { not: 'CANCELLED' } },
    }),
    prisma.expense.aggregate({
      where: { businessId: business.id, date: { gte: monthStart, lt: monthEnd } },
      _sum: { amount: true },
    }),
    totalReceivable(business.id),
    totalPayable(business.id),
    totalLoanOutstanding(business.id),
    prisma.party.count({ where: { businessId: business.id } }),
    prisma.item.count({ where: { businessId: business.id } }),
    prisma.invoice.findMany({
      where: { businessId: business.id, status: { not: 'CANCELLED' } },
      include: { party: { select: { name: true } } },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      take: 5,
    }),
    prisma.$queryRaw<[{ stock_value: string | null }]>`
      SELECT SUM("stockQty"::numeric * "purchasePrice"::numeric)::text AS stock_value
      FROM "Item"
      WHERE "businessId" = ${business.id}
        AND "purchasePrice" IS NOT NULL
        AND "stockQty"::numeric > 0
    `,
    prisma.$queryRaw<Array<{ id: string; name: string; stockQty: string; unit: string; lowStockAt: string }>>`
      SELECT id, name, "stockQty"::text, unit, "lowStockAt"::text
      FROM "Item"
      WHERE "businessId" = ${business.id}
        AND "lowStockAt" IS NOT NULL
        AND "stockQty"::numeric <= "lowStockAt"::numeric
      ORDER BY name
      LIMIT 5
    `,
    prisma.item.count({ where: { businessId: business.id, stockQty: { lt: 0 } } }),
    (() => {
      const sixMonthsAgo = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1))
      return prisma.$queryRaw<Array<{ month: string; total: string }>>`
        SELECT to_char(date, 'YYYY-MM') AS month, COALESCE(SUM(total)::text, '0') AS total
        FROM "Invoice"
        WHERE "businessId" = ${business.id}
          AND status != 'CANCELLED'
          AND date >= ${sixMonthsAgo}
        GROUP BY to_char(date, 'YYYY-MM')
        ORDER BY month
      `
    })(),
  ])

  const sales = money(salesAgg._sum.total ?? 0)
  const expenses = money(expensesAgg._sum.amount ?? 0)
  const stockValue = money(stockValueResult[0]?.stock_value ?? 0)

  const allStats: { label: string; value: string; href: string; danger?: boolean; ownerOnly?: boolean }[] = [
    { label: `Sales · ${monthLabel}`, value: `₹${formatINR(sales)}`, href: '/invoices' },
    { label: 'Invoices this month', value: String(invoiceCount), href: '/invoices' },
    { label: `Expenses · ${monthLabel}`, value: `₹${formatINR(expenses)}`, href: '/expenses', ownerOnly: true },
    { label: 'Total receivable', value: `₹${formatINR(receivable)}`, href: '/receivables', danger: receivable.greaterThan(0) },
    { label: 'You owe suppliers', value: `₹${formatINR(payable)}`, href: '/payables', danger: payable.greaterThan(0) },
    { label: 'Loan outstanding', value: `₹${formatINR(loanOutstanding)}`, href: '/loans', danger: loanOutstanding.greaterThan(0), ownerOnly: true },
    { label: 'Stock value (at cost)', value: `₹${formatINR(stockValue)}`, href: '/items', ownerOnly: true },
    { label: 'Parties · Items', value: `${partyCount} · ${itemCount}`, href: '/parties' },
  ]
  // Staff don't see expenses, loans or stock value (cost-based)
  const stats = allStats.filter((s) => !s.ownerOnly || isOwner(role))

  return (
    <div className="grid gap-6">
      <PageHeader
        title={business.name}
        description="Your billing at a glance."
        action={<LinkButton href="/invoices/new">New invoice</LinkButton>}
      />

      {/* Stats grid */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map((stat) => (
          <Link key={stat.label} href={stat.href}>
            <Card className="p-4 hover:bg-canvas transition-colors cursor-pointer">
              <p className="text-xs text-muted">{stat.label}</p>
              <p className={`text-2xl font-bold mt-1 money ${stat.danger ? 'text-danger' : ''}`}>{stat.value}</p>
            </Card>
          </Link>
        ))}
      </div>

      {/* Revenue trend */}
      {revenueTrend.length > 0 && (() => {
        const trendData = revenueTrend.map((r) => ({
          month: r.month,
          label: new Date(r.month + '-01').toLocaleDateString('en-IN', { month: 'short', timeZone: 'UTC' }),
          value: Number(r.total),
        }))
        const maxVal = Math.max(...trendData.map((d) => d.value), 1)
        const barWidth = Math.floor(300 / trendData.length)
        const chartWidth = barWidth * trendData.length
        return (
          <Card className="p-4">
            <p className="text-xs text-muted mb-3">Revenue trend (last {trendData.length} months)</p>
            <svg viewBox={`0 0 ${chartWidth} 140`} className="w-full max-w-md" aria-label="Revenue bar chart">
              {trendData.map((d, i) => {
                const barH = Math.max(2, (d.value / maxVal) * 100)
                const x = i * barWidth
                return (
                  <g key={d.month}>
                    <rect
                      x={x + 4}
                      y={110 - barH}
                      width={barWidth - 8}
                      height={barH}
                      rx={3}
                      className="fill-brand"
                    />
                    <text x={x + barWidth / 2} y={125} textAnchor="middle" className="fill-muted text-[9px]">{d.label}</text>
                    <text x={x + barWidth / 2} y={106 - barH} textAnchor="middle" className="fill-ink text-[8px]">₹{formatINR(d.value)}</text>
                  </g>
                )
              })}
            </svg>
          </Card>
        )
      })()}

      {/* Recent invoices + Low stock */}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Card>
            <CardHeader
              title="Recent invoices"
              action={<LinkButton href="/invoices" variant="secondary" size="sm">View all</LinkButton>}
            />
            {recentInvoices.length === 0 ? (
              <EmptyState
                title="No invoices yet"
                description="Add a customer and an item, then raise your first invoice."
                action={<LinkButton href="/invoices/new">Create an invoice</LinkButton>}
              />
            ) : (
              <>
                <div className="hidden md:block">
                  <Table>
                    <thead>
                      <tr>
                        <Th>Number</Th>
                        <Th>Customer</Th>
                        <Th>Date</Th>
                        <Th numeric>Total</Th>
                        <Th>Status</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {recentInvoices.map((inv) => (
                        <tr key={inv.id} className="hover:bg-canvas">
                          <Td>
                            <Link href={`/invoices/${inv.id}`} className="font-medium text-brand hover:underline">
                              {inv.number}
                            </Link>
                          </Td>
                          <Td>{inv.party?.name ?? 'Walk-in Customer'}</Td>
                          <Td>{inv.date.toLocaleDateString('en-IN')}</Td>
                          <Td numeric>₹{formatINR(inv.total)}</Td>
                          <Td><Badge tone={STATUS_TONE[inv.status]}>{STATUS_LABEL[inv.status]}</Badge></Td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                </div>
                <div className="md:hidden divide-y divide-line">
                  {recentInvoices.map((inv) => (
                    <Link key={inv.id} href={`/invoices/${inv.id}`} className="block px-4 py-3 hover:bg-canvas">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-brand">{inv.number}</span>
                        <span className="text-xs text-muted">{inv.date.toLocaleDateString('en-IN')}</span>
                      </div>
                      <div className="mt-0.5 text-sm text-ink">{inv.party?.name ?? 'Walk-in Customer'}</div>
                      <div className="money mt-1 text-sm font-semibold">₹{formatINR(inv.total)}</div>
                    </Link>
                  ))}
                </div>
              </>
            )}
          </Card>
        </div>

        <div>
          <Card>
            <CardHeader title="Low stock" description="At or below the level you set." />
            {negativeStockCount > 0 && (
              <p className="border-b border-line px-4 py-2 text-sm">
                <Link href="/items?stock=negative" className="font-medium text-danger hover:underline">
                  {negativeStockCount} {negativeStockCount === 1 ? 'item is' : 'items are'} below zero stock
                </Link>
                <span className="text-muted"> — record the purchase or adjust stock.</span>
              </p>
            )}
            {lowStockItems.length === 0 ? (
              <p className="px-4 py-3 text-sm text-muted">Nothing running low.</p>
            ) : (
              <div className="divide-y divide-line">
                {lowStockItems.map((item) => (
                  <div key={item.id} className="px-4 py-2 text-sm flex justify-between items-center">
                    <Link href={`/items/${item.id}`} className="font-medium text-brand hover:underline">
                      {item.name}
                    </Link>
                    <span className="text-warning font-medium">
                      {Number(item.stockQty)} {item.unit}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  )
}
