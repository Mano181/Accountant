import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { PosTerminal } from '@/components/pos-terminal'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'POS — Accountant' }

export default async function POSPage() {
  const { business } = await requireBusiness()

  const customers = await prisma.party.findMany({
    where: { businessId: business.id, type: { in: ['CUSTOMER', 'BOTH'] } },
    select: { id: true, name: true },
    orderBy: { name: 'asc' },
  })

  return (
    <PosTerminal
      business={{
        id: business.id,
        name: business.name,
        stateCode: business.stateCode,
        address: business.address ?? null,
        phone: business.phone ?? null,
        gstin: business.gstin ?? null,
      }}
      customers={customers}
    />
  )
}
