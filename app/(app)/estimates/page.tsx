import Link from 'next/link'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { formatINR } from '@/lib/gst'
import { PageHeader, LinkButton, Card, Table, Th, Td, EmptyState, Badge, PaginationBar } from '@/components/ui'
import { SearchBar } from '@/components/search-bar'
import { EstimateStatus } from '@prisma/client'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Estimates — Accountant' }

const STATUS_TONE = {
  DRAFT: 'neutral',
  SENT: 'brand',
  ACCEPTED: 'positive',
  EXPIRED: 'neutral',
} as const

const STATUS_LABEL = {
  DRAFT: 'Draft',
  SENT: 'Sent',
  ACCEPTED: 'Accepted',
  EXPIRED: 'Expired',
} as const

const PAGE_SIZE = 50

const STATUS_OPTIONS = [
  { value: 'DRAFT', label: 'Draft' },
  { value: 'SENT', label: 'Sent' },
  { value: 'ACCEPTED', label: 'Accepted' },
  { value: 'EXPIRED', label: 'Expired' },
]

export default async function EstimatesPage(
  props: { searchParams: Promise<{ page?: string; q?: string; status?: string }> }
) {
  const { page: pageStr, q, status } = await props.searchParams
  const page = Math.max(1, parseInt(pageStr ?? '1', 10) || 1)
  const { business } = await requireBusiness()

  const where = {
    businessId: business.id,
    ...(status && Object.keys(EstimateStatus).includes(status)
      ? { status: status as EstimateStatus }
      : {}),
    ...(q
      ? {
          OR: [
            { number: { contains: q, mode: 'insensitive' as const } },
            { party: { name: { contains: q, mode: 'insensitive' as const } } },
          ],
        }
      : {}),
  }

  const [estimates, total] = await Promise.all([
    prisma.estimate.findMany({
      where,
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: { party: { select: { name: true } } },
    }),
    prisma.estimate.count({ where }),
  ])

  const extraParams: Record<string, string> = {}
  if (q) extraParams.q = q
  if (status) extraParams.status = status

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Estimates"
        description="Quotes sent to customers. Convert an accepted estimate into an invoice."
        action={<LinkButton href="/estimates/new">New estimate</LinkButton>}
      />

      <SearchBar placeholder="Search by number or customer…" statusOptions={STATUS_OPTIONS} />

      <Card>
        {estimates.length === 0 ? (
          <EmptyState
            title="No estimates yet"
            description="Create a quote for a customer and it will appear here."
            action={<LinkButton href="/estimates/new">New estimate</LinkButton>}
          />
        ) : (
          <>
            {/* Desktop table */}
            <div className="hidden md:block">
              <Table>
                <thead>
                  <tr>
                    <Th>Number</Th>
                    <Th>Date</Th>
                    <Th>Customer</Th>
                    <Th>Valid until</Th>
                    <Th numeric>Total</Th>
                    <Th>Status</Th>
                  </tr>
                </thead>
                <tbody>
                  {estimates.map((est) => (
                    <tr key={est.id} className="hover:bg-canvas">
                      <Td>
                        <Link href={`/estimates/${est.id}`} className="font-medium text-brand hover:underline">
                          {est.number}
                        </Link>
                      </Td>
                      <Td>{est.date.toLocaleDateString('en-IN')}</Td>
                      <Td>{est.party.name}</Td>
                      <Td>{est.validUntil ? est.validUntil.toLocaleDateString('en-IN') : '—'}</Td>
                      <Td numeric>₹{formatINR(est.total)}</Td>
                      <Td>
                        <Badge tone={STATUS_TONE[est.status]}>{STATUS_LABEL[est.status]}</Badge>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
            {/* Mobile cards */}
            <div className="md:hidden divide-y divide-line">
              {estimates.map((est) => (
                <Link key={est.id} href={`/estimates/${est.id}`} className="block px-4 py-3 hover:bg-canvas">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-medium text-brand">{est.number}</span>
                    <span className="text-xs text-muted">{est.date.toLocaleDateString('en-IN')}</span>
                  </div>
                  <div className="mt-0.5 text-sm text-ink">{est.party.name}</div>
                  <div className="mt-1 flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold">₹{formatINR(est.total)}</span>
                    {est.validUntil && (
                      <span className="text-xs text-muted">valid till {est.validUntil.toLocaleDateString('en-IN')}</span>
                    )}
                    <Badge tone={STATUS_TONE[est.status]}>{STATUS_LABEL[est.status]}</Badge>
                  </div>
                </Link>
              ))}
            </div>
          </>
        )}
        <PaginationBar page={page} pageSize={PAGE_SIZE} total={total} basePath="/estimates" extraParams={extraParams} />
      </Card>
    </div>
  )
}
