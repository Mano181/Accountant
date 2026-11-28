import Link from 'next/link'
import { Suspense } from 'react'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import type { Prisma } from '@prisma/client'
import { partyOutstanding } from '@/lib/balances'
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
} from '@/components/ui'
import { SearchBar } from '@/components/search-bar'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Parties — Accountant' }

const PAGE_SIZE = 50

const VALID_TYPES = ['CUSTOMER', 'SUPPLIER', 'BOTH'] as const
type PartyType = typeof VALID_TYPES[number]

export default async function PartiesPage(
  props: { searchParams: Promise<{ page?: string; q?: string; status?: string }> }
) {
  const { page: pageStr, q, status } = await props.searchParams
  const page = Math.max(1, parseInt(pageStr ?? '1', 10) || 1)
  const { business } = await requireBusiness()

  const typeValue = VALID_TYPES.includes(status as PartyType) ? (status as PartyType) : undefined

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
  }

  const [parties, total, outstanding] = await Promise.all([
    prisma.party.findMany({
      where,
      orderBy: { name: 'asc' },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    prisma.party.count({ where }),
    partyOutstanding(business.id),
  ])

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
        <SearchBar
          placeholder="Search by name, GSTIN, or phone…"
          statusOptions={[
            { value: 'CUSTOMER', label: 'Customer' },
            { value: 'SUPPLIER', label: 'Supplier' },
            { value: 'BOTH', label: 'Both' },
          ]}
        />
      </Suspense>

      <Card>
        {parties.length === 0 ? (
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
                    <Th>Name</Th>
                    <Th>Type</Th>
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
          extraParams={{ ...(q ? { q } : {}), ...(status ? { status } : {}) }}
        />
      </Card>
    </div>
  )
}
