import { NextRequest, NextResponse } from 'next/server'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { money } from '@/lib/gst'

export async function GET(req: NextRequest) {
  const { business } = await requireBusiness()
  const partyId = req.nextUrl.searchParams.get('partyId')
  if (!partyId) return NextResponse.json([])

  const purchases = await prisma.purchase.findMany({
    where: { partyId, businessId: business.id, status: { notIn: ['PAID', 'CANCELLED'] } },
    orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    select: { id: true, billNo: true, date: true, total: true, amountPaid: true },
  })

  return NextResponse.json(
    purchases.map((p) => ({
      id: p.id,
      number: p.billNo ?? '—',
      date: p.date.toISOString().slice(0, 10),
      total: Number(p.total).toFixed(2),
      outstanding: money(p.total).minus(money(p.amountPaid)).toFixed(2),
    })),
  )
}
