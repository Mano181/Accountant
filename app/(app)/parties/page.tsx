import Link from 'next/link'
import { Suspense } from 'react'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import type { Prisma } from '@prisma/client'
import { partyOutstanding } from '@/lib/balances'
import { listSort } from '@/lib/list-sort'
import { stateLabel } from '@/lib/states'
import { PARTY_TYPE_LABEL } from '@/lib/invoice-display'
import { formatINR } from '@/lib/gst'
import {
  PageHeader,
  LinkButton,
  Card,
  Table,
  Th,
  Td,
  EmptyState,
  Badge,
  PaginationBar,
  SortableHeader,
} from '@/components/ui'
import { ListToolbar } from '@/components/list-toolbar'
import { NoMatches } from '@/components/no-matches'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Parties — Accountant' }

const PAGE_SIZE = 50

const VALID_TYPES = ['CUSTOMER', 'SUPPLIER', 'BOTH'] as const
type PartyType = typeof VALID_TYPES[number]

export default async function PartiesPage(
  props: { searchParams: Promise<{ page?: string; q?: string; status?: string; sort?: string; dir?: string }> }
) {
  const { page: pageStr, q, status, sort, dir } = await props.searchParams
  const page = Math.max(1, parseInt(pageStr ?? '1', 10) || 1)
  const { business } = await requireBusiness()

  const typeValue = VALID_TYPES.includes(status as PartyType) ? (status as PartyType) : undefined

  const sorted = listSort(sort, dir, ['name', 'type'] as const, 'name', 'asc')
  const outstanding = await partyOutstanding(business.id)
  const withDues = status === 'DUES'
  const dueIds = withDues
    ? [...outstanding.entries()].filter(([, d]) => !d.isZero()).map(([id]) => id)
    : undefined

  const where: Prisma.PartyWhereInput = {
    businessId: business.id,
    ...(q ? {
      OR: [
        { name: { contains: q, mode: 'insensitive' } },
        { gstin: { contains: q, mode: 'insensitive' } },
        { phone: { contains: q, mode: 'insensitive' } },
      ],
    } : {}),
    ...(typeValue ? { type: typeValue } : {}),
    ...(dueIds ? { id: { in: dueIds } } : {}),
  }

  const [parties, total] = await Promise.all([
    prisma.party.findMany({
      where,
      orderBy: sorted.col === 'type' ? [{ type: sorted.dir }, { name: 'asc' }] : { name: sorted.dir },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    prisma.party.count({ where }),
  ])

  const sortExtra: Record<string, string> = { ...(q && { q }), ...(status && { status }) }

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Parties"
        description="Customers and suppliers you trade with."
        action={
          <div className="flex gap-2">
            <LinkButton href="/parties/import" variant="secondary">Import</LinkButton>
            <LinkButton href="/parties/new">Add party</LinkButton>
          </div>
        }
      />

      <Suspense>
        <ListToolbar
          allLabel="All parties"
          placeholder="Search by name, GSTIN, or phone…"
          statusOptions={[
            { value: 'CUSTOMER', label: 'Customer' },
            { value: 'SUPPLIER', label: 'Supplier' },
            { value: 'BOTH', label: 'Both' },
            { value: 'DUES', label: 'With dues' },
          ]} count={total} />
      </Suspense>

      <Card>
        {parties.length === 0 && (q || status) ? (
          <NoMatches clearHref="/parties" />
        ) : parties.length === 0 ? (
          <EmptyState
            title="No parties yet"
            description="Add a customer to raise your first invoice."
            action={
              <LinkButton href="/parties/new" variant="secondary">
                Add your first party
              </LinkButton>
            }
          />
        ) : (
          <>
            <div className="hidden md:block">
              <Table>
                <thead>
                  <tr>
                    <SortableHeader label="Name" column="name" sort={sorted.col} dir={sorted.dir} basePath="/parties" extraParams={sortExtra} />
                    <SortableHeader label="Type" column="type" sort={sorted.col} dir={sorted.dir} basePath="/parties" extraParams={sortExtra} />
                    <Th>Phone</Th>
                    <Th>GSTIN</Th>
                    <Th>State</Th>
                    <Th numeric>Outstanding</Th>
                  </tr>
                </thead>
                <tbody>
                  {parties.map((party) => {
                    const due = outstanding.get(party.id)
                    return (
                      <tr key={party.id} className="hover:bg-canvas">
                        <Td>
                          <Link
                            href={`/parties/${party.id}`}
                            className="font-medium text-brand hover:underline"
                          >
                            {party.name}
                          </Link>
                        </Td>
                        <Td>
                          <Badge tone={party.type === 'SUPPLIER' ? 'neutral' : 'brand'}>
                            {PARTY_TYPE_LABEL[party.type]}
                          </Badge>
                        </Td>
                        <Td>{party.phone ?? '—'}</Td>
                        <Td className="font-mono text-xs">{party.gstin ?? '—'}</Td>
                        <Td>{stateLabel(party.stateCode)}</Td>
                        <Td numeric className={due?.greaterThan(0) ? 'text-danger' : ''}>
                          ₹{formatINR(due ?? 0)}
                        </Td>
                      </tr>
                    )
                  })}
                </tbody>
              </Table>
            </div>
            <div className="md:hidden divide-y divide-line">
              {parties.map((party) => {
                const due = outstanding.get(party.id)
                return (
                  <Link key={party.id} href={`/parties/${party.id}`} className="block px-4 py-3 hover:bg-canvas">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-brand">{party.name}</span>
                      <Badge tone={party.type === 'SUPPLIER' ? 'neutral' : 'brand'}>
                        {PARTY_TYPE_LABEL[party.type]}
                      </Badge>
                    </div>
                    {due?.greaterThan(0) && (
                      <div className="money mt-0.5 text-sm text-danger">₹{formatINR(due)} outstanding</div>
                    )}
                  </Link>
                )
              })}
            </div>
          </>
        )}
        <PaginationBar
          page={page}
          pageSize={PAGE_SIZE}
          total={total}
          basePath="/parties"
          extraParams={{ ...(q ? { q } : {}), ...(status ? { status } : {}), ...(sort ? { sort } : {}), ...(dir ? { dir } : {}) }}
        />
      </Card>
    </div>
  )
}
