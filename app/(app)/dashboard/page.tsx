import Link from 'next/link'
import { requireBusiness } from '@/lib/tenant'
import { isOwner } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { totalReceivable, totalPayable, totalLoanOutstanding } from '@/lib/balances'
import { money, formatRupees } from '@/lib/gst'
import { todayIST, istMonthRange, todayISTString } from '@/lib/dates'
import { whatsappLink } from '@/lib/whatsapp'
import { accountBalances } from '@/lib/accounts'
import { profitAndLoss } from '@/lib/reports'
import { monthBuckets, fyOfMonth, parseISODate } from '@/lib/period-range'
import { PageHeader, Card, CardHeader, Table, Th, Td, LinkButton, EmptyState, StatusBadge, StatCard } from '@/components/ui'
import { ClickableRow } from '@/components/clickable-row'
import { BackupBanner } from '@/components/backup-banner'
import { BarsChart, Sparkline } from '@/components/charts'
import { ArrowDownToLine, FilePlus, Receipt, ShoppingCart } from 'lucide-react'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Dashboard — Accountant' }

export default async function DashboardPage() {
  const { business, role } = await requireBusiness()

  // "Today" and "this month" are India calendar dates (stored as UTC midnight)
  const today = todayIST()
  const weekEnd = new Date(today.getTime() + 7 * 86_400_000)
  const { start: monthStart, end: monthEnd } = istMonthRange()
  // Last 12 India months, this one included (the chart's x-axis; also bounds its queries)
  const buckets = monthBuckets({ from: new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 11, 1)).toISOString().slice(0, 10), to: new Date(monthEnd.getTime() - 86_400_000).toISOString().slice(0, 10) })
  const chartFrom = buckets[0].start
  const todayStr = todayISTString()
  const monthShort = monthStart.toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' })

  const [
    salesAgg,
    invoiceCount,
    expensesAgg,
    receivable,
    payable,
    loanOutstanding,
    recentInvoices,
    stockAgg,
    lowStockItems,
    negativeStockCount,
    salesByMonth,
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
    prisma.item.aggregate({ where: { businessId: business.id }, _sum: { stockValue: true } }),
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
    prisma.$queryRaw<Array<{ month: string; total: string }>>`
      SELECT to_char(date, 'YYYY-MM') AS month, COALESCE(SUM(total)::text, '0') AS total
      FROM "Invoice"
      WHERE "businessId" = ${business.id}
        AND status != 'CANCELLED'
        AND date >= ${chartFrom} AND date < ${monthEnd}
      GROUP BY to_char(date, 'YYYY-MM')
    `,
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

  // This month's money in, day by day, and the daily sales line (sparklines)
  const [dailySales, dailyReceived, chequesToDeposit, chequeCount] = await Promise.all([
    prisma.invoice.groupBy({
      by: ['date'],
      where: { businessId: business.id, date: { gte: monthStart, lt: monthEnd }, status: { not: 'CANCELLED' } },
      _sum: { total: true },
    }),
    prisma.payment.groupBy({
      by: ['date'],
      where: { businessId: business.id, date: { gte: monthStart, lt: monthEnd }, writeOff: false },
      _sum: { amount: true },
    }),
    // Cheques are the owner's page (see /cheques), so staff don't get these
    isOwner(role)
      ? prisma.payment.findMany({
          where: { businessId: business.id, mode: 'CHEQUE', chequeStatus: 'RECEIVED' },
          include: { party: { select: { name: true } } },
          orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
          take: 5,
        })
      : [],
    isOwner(role)
      ? prisma.payment.count({ where: { businessId: business.id, mode: 'CHEQUE', chequeStatus: 'RECEIVED' } })
      : 0,
  ])

  // Orders still to bill or to receive (they change nothing in the books until a bill is made)
  const [saleOrdersOpen, purchaseOrdersOpen] = await Promise.all([
    prisma.saleOrder.count({ where: { businessId: business.id, status: { in: ['OPEN', 'PARTIAL'] } } }),
    prisma.purchaseOrder.count({ where: { businessId: business.id, status: { in: ['OPEN', 'PARTIAL'] } } }),
  ])

  // Money in hand and this month's profit: owner only, so staff don't pay for these queries
  const purchasesByMonth = isOwner(role)
    ? await prisma.$queryRaw<Array<{ month: string; total: string }>>`
        SELECT to_char(date, 'YYYY-MM') AS month, COALESCE(SUM(total)::text, '0') AS total
        FROM "Purchase"
        WHERE "businessId" = ${business.id}
          AND status != 'CANCELLED'
          AND date >= ${chartFrom} AND date < ${monthEnd}
        GROUP BY to_char(date, 'YYYY-MM')
      `
    : []
  const [balances, monthPL] = isOwner(role)
    ? await Promise.all([accountBalances(business.id), profitAndLoss(business.id, monthStart, monthEnd)])
    : [null, null]

  // Receivable, payable and cash at the end of each of the last 5 months, for the sparklines
  const pastMonthStarts = [4, 3, 2, 1, 0].map((k) => new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - k, 1)))
  const [receivableHistory, payableHistory, cashHistory] = await Promise.all([
    Promise.all(pastMonthStarts.map((d) => totalReceivable(business.id, d))),
    Promise.all(pastMonthStarts.map((d) => totalPayable(business.id, d))),
    isOwner(role)
      ? Promise.all(pastMonthStarts.map((d) => accountBalances(business.id, d)))
      : Promise.resolve([]),
  ])

  const salesMap = new Map(salesByMonth.map((r) => [r.month, Number(r.total)]))
  const purchaseMap = new Map(purchasesByMonth.map((r) => [r.month, Number(r.total)]))
  const trendRows = buckets.map((b) => {
    const d = parseISODate(`${b.key}-01`) as Date
    return {
      label: b.label,
      title: `${d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })} · ${fyOfMonth(d.getUTCFullYear(), d.getUTCMonth())}`,
      sales: salesMap.get(b.key) ?? 0,
      ...(isOwner(role) ? { purchases: purchaseMap.get(b.key) ?? 0 } : {}),
    }
  })

  // Running totals through today for the month's sparklines
  const daysSoFar = today.getUTCDate()
  const cumulative = (rows: { date: Date; v: number }[]) => {
    const byDay = new Map(rows.map((r) => [r.date.getUTCDate(), r.v]))
    let run = 0
    return Array.from({ length: daysSoFar }, (_, i) => (run += byDay.get(i + 1) ?? 0))
  }
  const salesSpark = cumulative(dailySales.map((r) => ({ date: r.date, v: Number(r._sum.total ?? 0) })))
  const receivedSpark = cumulative(dailyReceived.map((r) => ({ date: r.date, v: Number(r._sum.amount ?? 0) })))
  const receivedMonth = dailyReceived.reduce((t, r) => t.plus(money(r._sum.amount ?? 0)), money(0))

  const todaySales = money(todaySalesAgg._sum.total ?? 0)
  const modeLabel: Record<string, string> = { CASH: 'Cash', UPI: 'UPI', CARD: 'Card', BANK_TRANSFER: 'Bank', CHEQUE: 'Cheque', OTHER: 'Other' }
  const receivedToday = todayPayments.map((p) => ({ label: modeLabel[p.mode] ?? p.mode, amount: money(p._sum.amount ?? 0) }))

  const sales = money(salesAgg._sum.total ?? 0)
  const expenses = money(expensesAgg._sum.amount ?? 0)
  const stockValue = money(stockAgg._sum.stockValue ?? 0)

  const owner = isOwner(role)
  const monthRange = `from=${monthStart.toISOString().slice(0, 10)}&to=${new Date(monthEnd.getTime() - 86_400_000).toISOString().slice(0, 10)}`
  const cashNow = balances ? balances.cash.plus(balances.bank) : null

  // Plain tiles with no history. Staff don't see expenses, loans or stock value (cost-based).
  const extraStats: { label: string; value: string; href: string; danger?: boolean }[] = [
    ...(monthPL ? [{ label: `Profit · ${monthShort}`, value: formatRupees(monthPL.netProfit), href: '/reports/pl', danger: monthPL.netProfit.isNegative() }] : []),
    ...(owner ? [{ label: `Expenses · ${monthShort}`, value: formatRupees(expenses), href: '/expenses' }] : []),
    ...(saleOrdersOpen > 0 ? [{ label: 'Sale orders to bill', value: String(saleOrdersOpen), href: '/sale-orders?status=OPEN' }] : []),
    ...(purchaseOrdersOpen > 0 ? [{ label: 'Purchase orders to receive', value: String(purchaseOrdersOpen), href: '/purchase-orders?status=OPEN' }] : []),
    ...(owner ? [
      { label: 'Loan outstanding', value: formatRupees(loanOutstanding), href: '/loans' },
      { label: 'Stock value (at cost)', value: formatRupees(stockValue), href: '/reports/stock' },
    ] : []),
  ]

  // Cash in hand can't really be negative: an entry is missing
  const cashBelowZero = balances?.cash.isNegative() ?? false
  const hasAttention =
    cashBelowZero ||
    overdueCustomers.length > 0 || dueSoonPurchases.length > 0 || chequesToDeposit.length > 0 ||
    lowStockItems.length > 0 || negativeStockCount > 0
  const dateFmt = (d: Date) => new Date(d).toLocaleDateString('en-IN', { timeZone: 'UTC' })
  const viewAll = (href: string) => (
    <Link href={href} className="shrink-0 text-xs font-medium text-brand hover:underline">View all</Link>
  )
  const sectionHead = (title: string, href: string) => (
    <div className="flex items-center justify-between gap-2 bg-canvas px-4 py-1.5">
      <h3 className="text-xs font-semibold text-muted">{title}</h3>
      {viewAll(href)}
    </div>
  )

  return (
    <div className="grid gap-6">
      <PageHeader title={business.name} description="Your billing at a glance." />
      {owner && <BackupBanner />}

      {/* Quick actions */}
      <div className="flex flex-wrap gap-2">
        <LinkButton href="/invoices/new" icon={<FilePlus className="h-4 w-4" aria-hidden="true" />}>New invoice</LinkButton>
        <LinkButton href="/payments/new" variant="secondary" icon={<ArrowDownToLine className="h-4 w-4" aria-hidden="true" />}>Money in</LinkButton>
        <LinkButton href="/purchases/new" variant="secondary" icon={<ShoppingCart className="h-4 w-4" aria-hidden="true" />}>New purchase</LinkButton>
        {owner && <LinkButton href="/expenses/new" variant="secondary" icon={<Receipt className="h-4 w-4" aria-hidden="true" />}>Expense</LinkButton>}
      </div>

      {/* Today: opens today's invoices */}
      <Link
        href={`/invoices?from=${todayStr}&to=${todayStr}`}
        className="block rounded-lg focus-visible:outline-2 focus-visible:outline-brand"
        aria-label="Today's invoices"
      >
        <Card className="p-4 transition-shadow hover:shadow-md">
          <p className="text-xs font-medium text-muted">Today</p>
          <div className="mt-1 flex flex-wrap items-end gap-x-8 gap-y-2">
            <div>
              <p className="money text-2xl font-bold">{formatRupees(todaySales)}</p>
              <p className="text-xs text-muted">{todaySalesAgg._count.id} {todaySalesAgg._count.id === 1 ? 'sale' : 'sales'}</p>
            </div>
            {receivedToday.length === 0 ? (
              <p className="text-sm text-muted">No money received yet today.</p>
            ) : (
              receivedToday.map((r) => (
                <div key={r.label}>
                  <p className="money text-lg font-semibold">{formatRupees(r.amount)}</p>
                  <p className="text-xs text-muted">{r.label} received</p>
                </div>
              ))
            )}
          </div>
        </Card>
      </Link>

      {/* Headline numbers with a small trend */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 xl:grid-cols-5">
        <StatCard
          label={`Sales · ${monthShort}`}
          value={formatRupees(sales)}
          hint={`${invoiceCount} ${invoiceCount === 1 ? 'invoice' : 'invoices'}`}
          href={`/invoices?${monthRange}`}
          trend={<Sparkline values={salesSpark} />}
        />
        <StatCard
          label={`Received · ${monthShort}`}
          value={formatRupees(receivedMonth)}
          hint="From customers"
          href={`/payments?${monthRange}`}
          trend={<Sparkline values={receivedSpark} color="var(--color-positive)" />}
        />
        <StatCard
          label="Customers owe you"
          value={<span className={overdueCustomers.length > 0 ? 'text-danger' : undefined}>{formatRupees(receivable)}</span>}
          hint={overdueCustomers.length > 0 ? 'Some of it is overdue' : 'Nothing overdue'}
          href="/receivables"
          trend={<Sparkline values={[...receivableHistory.map((d) => d.toNumber())]} />}
        />
        <StatCard
          label="You owe suppliers"
          value={<span className={overdueSuppliers > 0 ? 'text-danger' : undefined}>{formatRupees(payable)}</span>}
          hint={overdueSuppliers > 0 ? `${overdueSuppliers} overdue ${overdueSuppliers === 1 ? 'bill' : 'bills'}` : 'Nothing overdue'}
          href="/payables"
          trend={<Sparkline values={[...payableHistory.map((d) => d.toNumber())]} color="var(--color-muted)" />}
        />
        {cashNow && balances && (
          <StatCard
            label="Cash & bank"
            value={formatRupees(cashNow)}
            hint={`Cash ${formatRupees(balances.cash)} · Bank ${formatRupees(balances.bank)}`}
            href="/accounts"
            trend={<Sparkline values={cashHistory.map((b) => b.cash.plus(b.bank).toNumber())} color="var(--color-positive)" />}
          />
        )}
      </div>

      {extraStats.length > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))]">
          {extraStats.map((stat) => (
            <StatCard
              key={stat.label}
              label={stat.label}
              value={<span className={stat.danger ? 'text-danger' : undefined}>{stat.value}</span>}
              href={stat.href}
            />
          ))}
        </div>
      )}

      {/* Needs attention (first on phones) + recent invoices */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="content-start self-start lg:order-last">
          <CardHeader title="Needs attention" description="Money to chase, pay or deposit, and stock running out." />
          {!hasAttention ? (
            <p className="px-4 py-3 text-sm text-muted">All clear: nobody overdue, nothing due this week, no cheques waiting, no stock low.</p>
          ) : (
            <div>
              {cashBelowZero && balances && (
                <section aria-label="Cash below zero">
                  {sectionHead('Cash in hand', '/accounts')}
                  <p className="px-4 py-2 text-sm">
                    <Link href="/accounts" className="font-medium text-danger hover:underline">Cash shows {formatRupees(balances.cash)}</Link>
                    <span className="text-muted">. It can&apos;t be below zero: a bank or UPI payment may be entered as cash, or money in is missing.</span>
                  </p>
                </section>
              )}
              {overdueCustomers.length > 0 && (
                <section aria-label="Overdue customers">
                  {sectionHead('Overdue customers', '/receivables')}
                  <div className="divide-y divide-line">
                    {overdueCustomers.map((c) => (
                      <div key={c.id} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
                        <div className="min-w-0">
                          <Link href={`/receivables/${c.id}`} className="block truncate font-medium text-brand hover:underline">{c.name}</Link>
                          <span className="text-xs text-muted">since {dateFmt(c.oldest)}</span>
                        </div>
                        <div className="flex shrink-0 items-center gap-3">
                          <span className="money font-medium text-danger">{formatRupees(money(c.due))}</span>
                          <a
                            href={whatsappLink(
                              c.phone,
                              `Hello ${c.name}, a gentle reminder from ${business.name}: ${formatRupees(money(c.due))} is overdue. Please pay when you can. Thank you.`,
                            )}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex min-h-11 items-center text-brand hover:underline sm:min-h-0"
                            aria-label={`Send ${c.name} a WhatsApp reminder`}
                          >
                            Remind
                          </a>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {dueSoonPurchases.length > 0 && (
                <section aria-label="Supplier dues this week">
                  {sectionHead('Supplier dues this week', '/payables')}
                  <div className="divide-y divide-line">
                    {dueSoonPurchases.map((p) => (
                      <div key={p.id} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
                        <div className="min-w-0">
                          <Link href={`/purchases/${p.id}`} className="block truncate font-medium text-brand hover:underline">{p.party.name}</Link>
                          <span className="text-xs text-muted">due {dateFmt(p.dueDate!)} · bill {p.billNo}</span>
                        </div>
                        <span className="money shrink-0 font-medium">{formatRupees(money(p.total).minus(money(p.amountPaid)))}</span>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {chequesToDeposit.length > 0 && (
                <section aria-label="Cheques to deposit">
                  {sectionHead(`Cheques to deposit (${chequeCount})`, '/cheques')}
                  <div className="divide-y divide-line">
                    {chequesToDeposit.map((c) => (
                      <div key={c.id} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
                        <div className="min-w-0">
                          <Link href="/cheques" className="block truncate font-medium text-brand hover:underline">{c.party?.name ?? 'Walk-in customer'}</Link>
                          <span className="text-xs text-muted">dated {dateFmt(c.date)}</span>
                        </div>
                        <span className="money shrink-0 font-medium">{formatRupees(money(c.amount))}</span>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {(lowStockItems.length > 0 || negativeStockCount > 0) && (
                <section aria-label="Low stock">
                  {sectionHead('Low stock', '/items?stock=low')}
                  {negativeStockCount > 0 && (
                    <p className="border-b border-line px-4 py-2 text-sm">
                      <Link href="/items?stock=negative" className="font-medium text-danger hover:underline">
                        {negativeStockCount} {negativeStockCount === 1 ? 'item is' : 'items are'} below zero stock
                      </Link>
                      <span className="text-muted"> — record the purchase or adjust stock.</span>
                    </p>
                  )}
                  <div className="divide-y divide-line">
                    {lowStockItems.map((item) => (
                      <div key={item.id} className="flex items-center justify-between px-4 py-2 text-sm">
                        <Link href={`/items/${item.id}`} className="font-medium text-brand hover:underline">{item.name}</Link>
                        <span className="font-medium text-warning">{Number(item.stockQty)} {item.unit}</span>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}
        </Card>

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
                        <ClickableRow key={inv.id} href={`/invoices/${inv.id}`}>
                          <Td>
                            <Link href={`/invoices/${inv.id}`} className="font-medium text-brand hover:underline">
                              {inv.number}
                            </Link>
                          </Td>
                          <Td>{inv.party?.name ?? 'Walk-in Customer'}</Td>
                          <Td>{inv.date.toLocaleDateString('en-IN')}</Td>
                          <Td numeric>{formatRupees(inv.total)}</Td>
                          <Td><StatusBadge status={inv.status} /></Td>
                        </ClickableRow>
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
                      <div className="money mt-1 text-sm font-semibold">{formatRupees(inv.total)}</div>
                    </Link>
                  ))}
                </div>
              </>
            )}
          </Card>
        </div>
      </div>

      {/* 12-month chart */}
      <Card className="p-4">
        <p className="mb-3 text-sm font-medium">{owner ? 'Sales and purchases' : 'Sales'}, last 12 months</p>
        {trendRows.some((r) => r.sales > 0 || (r.purchases ?? 0) > 0) ? (
          <BarsChart
            rows={trendRows}
            series={[
              { key: 'sales', name: 'Sales', color: 'var(--color-brand)' },
              ...(owner ? [{ key: 'purchases', name: 'Purchases', color: 'var(--color-muted)' }] : []),
            ]}
            summary={`${owner ? 'Sales and purchases' : 'Sales'} for each of the last 12 months, including GST.`}
          />
        ) : (
          <p className="text-sm text-muted">No sales in the last 12 months yet. The chart appears once you raise an invoice.</p>
        )}
      </Card>
    </div>
  )
}
