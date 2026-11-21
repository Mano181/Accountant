import { NextRequest, NextResponse } from 'next/server'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'

export async function GET(req: NextRequest) {
  const { business } = await requireBusiness()
  const q = req.nextUrl.searchParams.get('q')?.trim() ?? ''
  const limit = Math.min(Number(req.nextUrl.searchParams.get('limit') ?? '10'), 50)

  if (q.length < 1) return NextResponse.json([])

  const parties = await prisma.party.findMany({
    where: {
      businessId: business.id,
      type: { in: ['CUSTOMER', 'BOTH'] },
      OR: [
        { name: { contains: q, mode: 'insensitive' } },
        { phone: { contains: q } },
      ],
    },
    take: limit,
    orderBy: { name: 'asc' },
    select: {
      id: true,
      name: true,
      phone: true,
      gstin: true,
      stateCode: true,
    },
  })

  return NextResponse.json(parties)
}
