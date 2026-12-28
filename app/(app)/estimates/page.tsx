import Link from 'next/link'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { formatINR } from '@/lib/gst'
import { PageHeader, LinkButton, Card, Table, Th, Td, EmptyState, PaginationBar, StatusBadge } from '@/components/ui'
import { ClickableRow } from '@/components/clickable-row'
import { RowActions } from '@/components/row-actions'
import { ListToolbar } from '@/components/list-toolbar'
import { EstimateStatus, EstimateKind } from '@prisma/client'
import { NoMatches } from '@/components/no-matches'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Estimates and proformas — Accountant' }

const PAGE_SIZE = 50

const STATUS_OPTIONS = [
  { value: 'DRAFT', label: 'Draft' },
  { value: 'SENT', label: 'Sent' },
  { value: 'ACCEPTED', label: 'Accepted' },
  { value: 'EXPIRED', label: 'Expired' },
]

export default async function EstimatesPage(
  props: { searchParams: Promise<{ page?: string; q?: string; status?: string; kind?: string }> }
) {
  const { page: pageStr, q, status, kind } = await props.searchParams
  const page = Math.max(1, parseInt(pageStr ?? '1', 10) || 1)
  const { business } = await requireBusiness()

  const where = {
    businessId: business.id,
    ...(kind && Object.keys(EstimateKind).includes(kind) ? { kind: kind as EstimateKind } : {}),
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
  if (kind && Object.keys(EstimateKind).includes(kind)) extraParams.kind = kind
  const tabHref = (k: string) => { const sp = new URLSearchParams({ ...(q ? { q } : {}), ...(status ? { status } : {}), ...(k ? { kind: k } : {}) }); return sp.size ? `/estimates?${sp}` : '/estimates' }

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Estimates and proformas"
        description="Quotes sent to customers. Convert an accepted estimate or proforma into an invoice."
        action={
          <div className="flex gap-2">
            <LinkButton href="/estimates/new?kind=proforma" variant="secondary">New proforma</LinkButton>
            <LinkButton href="/estimates/new">New estimate</LinkButton>
          </div>
        }
      />

      <nav aria-label="Document type" className="flex gap-2 text-sm">
        {[['', 'All'], ['ESTIMATE', 'Estimates'], ['PROFORMA', 'Proformas']].map(([k, label]) => (
          <Link
            key={k}
            href={tabHref(k)}
            aria-current={(kind ?? '') === k ? 'page' : undefined}
            className={`rounded-md border px-3 py-1 ${(kind ?? '') === k ? 'border-brand bg-brand/10 font-medium text-brand' : 'border-line text-muted hover:bg-canvas'}`}
          >
            {label}
          </Link>
        ))}
      </nav>

      <ListToolbar placeholder="Search by number or customer…" statusOptions={STATUS_OPTIONS} count={total} />

      <Card>
        {estimates.length === 0 && (q || status || kind) ? (
          <NoMatches clearHref="/estimates" />
        ) : estimates.length === 0 ? (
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
                    <Th>Type</Th>
                    <Th>Date</Th>
                    <Th>Customer</Th>
                    <Th>Valid until</Th>
                    <Th numeric>Total</Th>
                    <Th>Status</Th>
                  <Th><span className="sr-only">Actions</span></Th></tr>
                </thead>
                <tbody>
                  {estimates.map((est) => (
                    <ClickableRow key={est.id} href={`/estimates/${est.id}`}>
                      <Td>
                        <Link href={`/estimates/${est.id}`} className="font-medium text-brand hover:underline">
                          {est.number}
                        </Link>
                      </Td>
                      <Td>{est.kind === 'PROFORMA' ? 'Proforma' : 'Estimate'}</Td>
                      <Td>{est.date.toLocaleDateString('en-IN')}</Td>
                      <Td>{est.party.name}</Td>
                      <Td>{est.validUntil ? est.validUntil.toLocaleDateString('en-IN') : '—'}</Td>
                      <Td numeric>₹{formatINR(est.total)}</Td>
                      <Td>
                        <StatusBadge status={est.status} kind="estimate" />
                      </Td>
                    <Td>
                <RowActions
                  label={`Actions for ${est.number}`}
                  actions={[
                    { label: 'Open', href: `/estimates/${est.id}` },
                    { label: 'Edit', href: `/estimates/${est.id}/edit` },
{ label: 'Duplicate', href: `/estimates/new?from=${est.id}${est.kind === 'PROFORMA' ? '&kind=proforma' : ''}` },
                  ]}
                />
              </Td>
            </ClickableRow>
                  ))}
                </tbody>
              </Table>
            </div>
            {/* Mobile cards */}
            <div className="md:hidden divide-y divide-line">
              {estimates.map((est) => (
                <Link key={est.id} href={`/estimates/${est.id}`} className="block px-4 py-3 hover:bg-canvas">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-medium text-brand">{est.number}{est.kind === 'PROFORMA' ? ' · Proforma' : ''}</span>
                    <span className="text-xs text-muted">{est.date.toLocaleDateString('en-IN')}</span>
                  </div>
                  <div className="mt-0.5 text-sm text-ink">{est.party.name}</div>
                  <div className="mt-1 flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold">₹{formatINR(est.total)}</span>
                    {est.validUntil && (
                      <span className="text-xs text-muted">valid till {est.validUntil.toLocaleDateString('en-IN')}</span>
                    )}
                    <StatusBadge status={est.status} kind="estimate" />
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
