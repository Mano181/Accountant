import { NextRequest, NextResponse } from 'next/server'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { money } from '@/lib/gst'

export async function GET(req: NextRequest) {
  const { business } = await requireBusiness()
  const partyId = req.nextUrl.searchParams.get('partyId')
  if (!partyId) return NextResponse.json([])

  const invoices = await prisma.invoice.findMany({
    where: { partyId, businessId: business.id, status: { notIn: ['PAID', 'CANCELLED'] } },
    orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    select: { id: true, number: true, date: true, total: true, amountPaid: true },
  })

  return NextResponse.json(
    invoices.map((inv) => ({
      id: inv.id,
      number: inv.number,
      date: inv.date.toISOString().slice(0, 10),
      total: Number(inv.total).toFixed(2),
      outstanding: money(inv.total).minus(money(inv.amountPaid)).toFixed(2),
    })),
  )
}
