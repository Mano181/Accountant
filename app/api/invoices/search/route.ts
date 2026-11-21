import { NextRequest, NextResponse } from 'next/server'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'

export async function GET(req: NextRequest) {
  const { business } = await requireBusiness()
  const q = req.nextUrl.searchParams.get('q')?.trim() ?? ''
  const limit = Math.min(Number(req.nextUrl.searchParams.get('limit') ?? '5'), 10)

  if (q.length < 1) return NextResponse.json([])

  const invoices = await prisma.invoice.findMany({
    where: {
      businessId: business.id,
      OR: [
        { number: { contains: q, mode: 'insensitive' } },
        { party: { name: { contains: q, mode: 'insensitive' } } },
      ],
    },
    orderBy: { createdAt: 'desc' },
    take: limit,
    select: {
      id: true,
      number: true,
      date: true,
      total: true,
      status: true,
      party: { select: { name: true } },
    },
  })

  return NextResponse.json(
    invoices.map((inv) => ({
      id: inv.id,
      number: inv.number,
      partyName: inv.party?.name ?? null,
      date: inv.date.toISOString(),
      total: Number(inv.total).toFixed(2),
      status: inv.status,
    })),
  )
}
