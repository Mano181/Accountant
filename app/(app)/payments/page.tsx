import Link from 'next/link'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { listSort, dateOrder } from '@/lib/list-sort'
import { formatINR, money } from '@/lib/gst'
import { PageHeader, Card, Table, Th, Td, LinkButton, Badge, EmptyState, PaginationBar, SortableHeader } from '@/components/ui'
import { ListToolbar, ParamSelect } from '@/components/list-toolbar'
import { NoMatches } from '@/components/no-matches'
import { isOwner } from '@/lib/roles'
import { accountOptions } from '@/lib/accounts'
import { PAYMENT_MODE_LABEL } from '@/lib/invoice-display'
import { PAYMENT_MODES, paymentListWhere } from '@/lib/payment-filters'
import { BulkForm, BulkRowCheckbox, BulkSelectAll, PaymentMoveBar } from '@/components/bulk-select'
import { ClickableRow } from '@/components/clickable-row'
import { movePaymentsAction } from './edit-actions'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Money in — Accountant' }

const PAGE_SIZE = 50

export default async function PaymentsPage(
  props: { searchParams: Promise<{ page?: string; q?: string; from?: string; to?: string; mode?: string; sort?: string; dir?: string }> }
) {
  const { page: pageStr, q, from, to, mode, sort, dir } = await props.searchParams
  const page = Math.max(1, parseInt(pageStr ?? '1', 10) || 1)
  const { business, role } = await requireBusiness()
  const owner = isOwner(role)

  const sorted = listSort(sort, dir, ['date','amount'] as const, 'date', 'desc')
  const filters = { q, from, to, mode }
  const where = paymentListWhere(business.id, filters)

  const [payments, count, accounts] = await Promise.all([
    prisma.payment.findMany({
      where,
      orderBy: sorted.col === 'amount' ? [{ amount: sorted.dir }] : dateOrder(sorted.dir),
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true,
        date: true,
        amount: true,
        mode: true,
        writeOff: true,
        reference: true,
        party: { select: { name: true } },
        allocations: {
          select: {
            amount: true,
            invoice: { select: { number: true } },
          },
        },
      },
    }),
    prisma.payment.count({ where }),
    accountOptions(business.id),
  ])

  const total = payments.reduce((s, p) => s + Number(p.amount), 0)

  const sortExtra: Record<string, string> = { ...(q && { q }), ...(from && { from }), ...(to && { to }), ...(mode && { mode }) }
  // Cheques move along on their own page, and a written-off debt was never money
  const movable = (p: (typeof payments)[number]) => p.mode !== 'CHEQUE' && !p.writeOff

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Money in"
        description={`${count} records · ₹${formatINR(total)} this page`}
        action={<LinkButton href="/payments/new">Record payment</LinkButton>}
      />

      <ListToolbar dateRange placeholder="Search by customer or reference…" count={count}>
        <ParamSelect
          param="mode"
          label="Payment mode"
          allLabel="All modes"
          options={PAYMENT_MODES.map((m) => ({ value: m, label: PAYMENT_MODE_LABEL[m] }))}
        />
      </ListToolbar>

      <Card>
        {payments.length === 0 && (q || from || to || mode) ? (
          <NoMatches clearHref="/payments" />
        ) : payments.length === 0 ? (
          <EmptyState
            title="No payments recorded yet"
            description="Record a payment from a customer and it will appear here."
            action={<LinkButton href="/payments/new">Record payment</LinkButton>}
          />
        ) : (
          <BulkForm
            // Ticks are dropped when the filters or the rows' modes change
            key={JSON.stringify([filters, page, payments.map((p) => p.mode)])}
            action={movePaymentsAction.bind(null, 'in')}
            eligibleIds={owner ? payments.filter(movable).map((p) => p.id) : []}
          >
          {owner && <PaymentMoveBar total={count} filters={filters} accounts={accounts} />}
          <Table>
            <thead>
              <tr>
                {owner && <Th><BulkSelectAll /></Th>}
                <SortableHeader label="Date" column="date" sort={sorted.col} dir={sorted.dir} basePath="/payments" extraParams={sortExtra} />
                <Th>Party</Th>
                <Th>Mode</Th>
                <Th className="hidden sm:table-cell">Reference</Th>
                <Th className="hidden sm:table-cell">Used on</Th>
                <SortableHeader label="Amount" column="amount" sort={sorted.col} dir={sorted.dir} basePath="/payments" extraParams={sortExtra} numeric />
              </tr>
            </thead>
            <tbody>
              {payments.map((p) => {
                const allocated = p.allocations.reduce((s, a) => s + Number(a.amount), 0)
                const unallocated = money(p.amount).minus(money(allocated))
                const invoiceNos = p.allocations.map((a) => a.invoice.number).join(', ')

                return (
                  <Row key={p.id} href={owner ? `/payments/${p.id}/edit` : undefined}>
                    {owner && <Td>{movable(p) && <BulkRowCheckbox id={p.id} label={`Select payment of ₹${formatINR(p.amount)}`} />}</Td>}
                    <Td>
                      {owner ? (
                        <Link href={`/payments/${p.id}/edit`} aria-label={`Edit payment of ₹${formatINR(p.amount)} on ${p.date.toLocaleDateString('en-IN')}`} className="font-medium text-brand hover:underline">
                          {p.date.toLocaleDateString('en-IN')}
                        </Link>
                      ) : p.date.toLocaleDateString('en-IN')}
                    </Td>
                    <Td>{p.party?.name ?? 'Walk-in'}</Td>
                    <Td>{p.writeOff ? <Badge tone="warning">Bad debt written off</Badge> : (PAYMENT_MODE_LABEL[p.mode])}</Td>
                    <Td className="hidden sm:table-cell">{p.reference ?? '—'}</Td>
                    <Td className="hidden sm:table-cell">
                      {invoiceNos || (
                        <Badge tone="warning">Advance</Badge>
                      )}
                      {unallocated.greaterThan(0) && invoiceNos && (
                        <span className="ml-1 text-xs text-muted">
                          +₹{formatINR(unallocated)} unallocated
                        </span>
                      )}
                    </Td>
                    <Td numeric>₹{formatINR(p.amount)}</Td>
                  </Row>
                )
              })}
            </tbody>
          </Table>
          </BulkForm>
        )}
        <PaginationBar page={page} pageSize={PAGE_SIZE} total={count} basePath="/payments" extraParams={{ ...(q && { q }), ...(from && { from }), ...(to && { to }), ...(mode && { mode }), ...(sort && { sort }), ...(dir && { dir }) }} />
      </Card>
    </div>
  )
}

/** Only the owner can open a payment to change it. */
function Row({ href, children }: { href?: string; children: React.ReactNode }) {
  return href ? <ClickableRow href={href}>{children}</ClickableRow> : <tr className="hover:bg-canvas">{children}</tr>
}
