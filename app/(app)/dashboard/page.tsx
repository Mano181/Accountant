import Link from 'next/link'
import { requireBusiness } from '@/lib/tenant'
import { isOwner } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { totalReceivable, totalPayable, totalLoanOutstanding } from '@/lib/balances'
import { formatINR, money } from '@/lib/gst'
import { todayIST, istMonthRange } from '@/lib/dates'
import { whatsappLink } from '@/lib/whatsapp'
import { accountBalances } from '@/lib/accounts'
import { profitAndLoss } from '@/lib/reports'
import { STATUS_LABEL, STATUS_TONE } from '@/lib/invoice-display'
import { PageHeader, Card, CardHeader, Table, Th, Td, Badge, LinkButton, EmptyState } from '@/components/ui'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Dashboard — Accountant' }

export default async function DashboardPage() {
  const { business, role } = await requireBusiness()

  // "Today" and "this month" are India calendar dates (stored as UTC midnight)
  const today = todayIST()
  const weekEnd = new Date(today.getTime() + 7 * 86_400_000)
  const { start: monthStart, end: monthEnd } = istMonthRange()
  const monthLabel = monthStart.toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })

  const [
    salesAgg,
    invoiceCount,
    expensesAgg,
    receivable,
    payable,
    loanOutstanding,
    recentInvoices,
    stockValueResult,
    lowStockItems,
    negativeStockCount,
    revenueTrend,
    todaySalesAgg,
    todayPayments,
    overdueCustomers,
    dueSoonPurchases,
    overdueSuppliers,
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
      const sixMonthsAgo = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 5, 1))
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
    prisma.invoice.aggregate({
      where: { businessId: business.id, date: today, status: { not: 'CANCELLED' } },
      _sum: { total: true },
      _count: { id: true },
    }),
    prisma.payment.groupBy({
      by: ['mode'],
      where: { businessId: business.id, date: today, writeOff: false },
      _sum: { amount: true },
    }),
    prisma.$queryRaw<Array<{ id: string; name: string; phone: string | null; due: string; oldest: Date }>>`
      SELECT p.id, p.name, p.phone, SUM(i.total - i."amountPaid")::text AS due, MIN(i."dueDate") AS oldest
      FROM "Invoice" i
      JOIN "Party" p ON p.id = i."partyId"
      WHERE i."businessId" = ${business.id}
        AND i.status::text IN ('UNPAID', 'PARTIAL')
        AND i."dueDate" < ${today}
      GROUP BY p.id, p.name, p.phone
      ORDER BY SUM(i.total - i."amountPaid") DESC
      LIMIT 5
    `,
    prisma.purchase.findMany({
      where: {
        businessId: business.id,
        status: { in: ['UNPAID', 'PARTIAL'] },
        dueDate: { gte: today, lt: weekEnd },
      },
      include: { party: { select: { name: true } } },
      orderBy: { dueDate: 'asc' },
      take: 5,
    }),
    prisma.purchase.count({
      where: { businessId: business.id, status: { in: ['UNPAID', 'PARTIAL'] }, dueDate: { lt: today } },
    }),
  ])

  // Orders still to bill or to receive (they change nothing in the books until a bill is made)
  const [saleOrdersOpen, purchaseOrdersOpen] = await Promise.all([
    prisma.saleOrder.count({ where: { businessId: business.id, status: { in: ['OPEN', 'PARTIAL'] } } }),
    prisma.purchaseOrder.count({ where: { businessId: business.id, status: { in: ['OPEN', 'PARTIAL'] } } }),
  ])

  // Money in hand and this month's profit: owner only, so staff don't pay for these queries
  const [balances, monthPL] = isOwner(role)
    ? await Promise.all([accountBalances(business.id), profitAndLoss(business.id, monthStart, monthEnd)])
    : [null, null]

  // Short rupee labels for the chart: ₹1.2L, ₹3.4Cr
  const short = (n: number) =>
    n >= 1e7 ? `₹${(n / 1e7).toFixed(1)}Cr` : n >= 1e5 ? `₹${(n / 1e5).toFixed(1)}L` : n >= 1e3 ? `₹${(n / 1e3).toFixed(1)}K` : `₹${Math.round(n)}`

  // Keep months with no sales in the chart (the query returns only months that have invoices)
  const trendByMonth = new Map(revenueTrend.map((r) => [r.month, Number(r.total)]))
  const trendMonths = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 5 + i, 1))
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
    return { month: key, total: trendByMonth.get(key) ?? 0 }
  })

  const todaySales = money(todaySalesAgg._sum.total ?? 0)
  const modeLabel: Record<string, string> = { CASH: 'Cash', UPI: 'UPI', CARD: 'Card', BANK_TRANSFER: 'Bank', CHEQUE: 'Cheque', OTHER: 'Other' }
  const receivedToday = todayPayments.map((p) => ({ label: modeLabel[p.mode] ?? p.mode, amount: money(p._sum.amount ?? 0) }))

  const sales = money(salesAgg._sum.total ?? 0)
  const expenses = money(expensesAgg._sum.amount ?? 0)
  const stockValue = money(stockValueResult[0]?.stock_value ?? 0)

  const allStats: { label: string; value: string; href: string; danger?: boolean; ownerOnly?: boolean }[] = [
    { label: `Sales · ${monthLabel}`, value: `₹${formatINR(sales)}`, href: '/invoices' },
    { label: 'Invoices this month', value: String(invoiceCount), href: '/invoices' },
    ...(balances ? [
      { label: 'Cash in hand', value: `₹${formatINR(balances.cash)}`, href: '/accounts' },
      { label: 'In bank', value: `₹${formatINR(balances.bank)}`, href: '/accounts' },
    ] : []),
    ...(monthPL ? [{ label: `Profit · ${monthLabel}`, value: `₹${formatINR(monthPL.netProfit)}`, href: '/reports/pl', danger: monthPL.netProfit.isNegative() }] : []),
    { label: `Expenses · ${monthLabel}`, value: `₹${formatINR(expenses)}`, href: '/expenses', ownerOnly: true },
    ...(saleOrdersOpen > 0 ? [{ label: 'Sale orders to bill', value: String(saleOrdersOpen), href: '/sale-orders?status=OPEN' }] : []),
    ...(purchaseOrdersOpen > 0 ? [{ label: 'Purchase orders to receive', value: String(purchaseOrdersOpen), href: '/purchase-orders?status=OPEN' }] : []),
    { label: 'Total receivable', value: `₹${formatINR(receivable)}`, href: '/receivables', danger: overdueCustomers.length > 0 },
    { label: 'You owe suppliers', value: `₹${formatINR(payable)}`, href: '/payables', danger: overdueSuppliers > 0 },
    { label: 'Loan outstanding', value: `₹${formatINR(loanOutstanding)}`, href: '/loans', ownerOnly: true },
    { label: 'Stock value (at cost)', value: `₹${formatINR(stockValue)}`, href: '/items', ownerOnly: true },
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

      {/* Today */}
      <Card className="p-4">
        <p className="text-xs text-muted">Today</p>
        <div className="mt-1 flex flex-wrap items-end gap-x-8 gap-y-2">
          <div>
            <p className="money text-2xl font-bold">₹{formatINR(todaySales)}</p>
            <p className="text-xs text-muted">{todaySalesAgg._count.id} {todaySalesAgg._count.id === 1 ? 'sale' : 'sales'}</p>
          </div>
          {receivedToday.length === 0 ? (
            <p className="text-sm text-muted">No money received yet today.</p>
          ) : (
            receivedToday.map((r) => (
              <div key={r.label}>
                <p className="money text-lg font-semibold">₹{formatINR(r.amount)}</p>
                <p className="text-xs text-muted">{r.label} received</p>
              </div>
            ))
          )}
        </div>
      </Card>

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
      {!trendMonths.some((m) => m.total > 0) && (
        <Card className="p-4">
          <p className="text-xs text-muted">Revenue trend</p>
          <p className="mt-1 text-sm text-muted">No sales in the last 6 months yet. The chart appears once you raise an invoice.</p>
        </Card>
      )}
      {trendMonths.some((m) => m.total > 0) && (() => {
        const trendData = trendMonths.map((r) => ({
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
                    <text x={x + barWidth / 2} y={106 - barH} textAnchor="middle" className="fill-ink text-[8px]">{short(d.value)}</text>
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

        <div className="grid content-start gap-4">
          <Card>
            <CardHeader title="Overdue customers" description="Biggest amounts past their due date." />
            {overdueCustomers.length === 0 ? (
              <p className="px-4 py-3 text-sm text-muted">Nobody is overdue.</p>
            ) : (
              <div className="divide-y divide-line">
                {overdueCustomers.map((c) => (
                  <div key={c.id} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
                    <div className="min-w-0">
                      <Link href={`/receivables/${c.id}`} className="block truncate font-medium text-brand hover:underline">
                        {c.name}
                      </Link>
                      <span className="text-xs text-muted">since {new Date(c.oldest).toLocaleDateString('en-IN', { timeZone: 'UTC' })}</span>
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                      <span className="money font-medium text-danger">₹{formatINR(money(c.due))}</span>
                      <a
                        href={whatsappLink(
                          c.phone,
                          `Hello ${c.name}, a gentle reminder from ${business.name}: ₹${formatINR(money(c.due))} is overdue. Please pay when you can. Thank you.`,
                        )}
                        target="_blank"
                        rel="noreferrer"
                        className="text-brand hover:underline"
                        aria-label={`Send ${c.name} a WhatsApp reminder`}
                      >
                        Remind
                      </a>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card>
            <CardHeader title="Supplier dues this week" description="Bills falling due in the next 7 days." />
            {dueSoonPurchases.length === 0 ? (
              <p className="px-4 py-3 text-sm text-muted">Nothing due this week.</p>
            ) : (
              <div className="divide-y divide-line">
                {dueSoonPurchases.map((p) => (
                  <div key={p.id} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
                    <div className="min-w-0">
                      <Link href={`/purchases/${p.id}`} className="block truncate font-medium text-brand hover:underline">
                        {p.party.name}
                      </Link>
                      <span className="text-xs text-muted">due {p.dueDate!.toLocaleDateString('en-IN', { timeZone: 'UTC' })} · bill {p.billNo}</span>
                    </div>
                    <span className="money shrink-0 font-medium">₹{formatINR(money(p.total).minus(money(p.amountPaid)))}</span>
                  </div>
                ))}
              </div>
            )}
          </Card>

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
