import { packFields } from '@/lib/units'
import { NextRequest, NextResponse } from 'next/server'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'

export async function GET(req: NextRequest) {
  const { business } = await requireBusiness()
  const q = req.nextUrl.searchParams.get('q')?.trim() ?? ''
  const limit = Math.min(Number(req.nextUrl.searchParams.get('limit') ?? '20'), 50)

  if (q.length < 1) return NextResponse.json([])

  const items = await prisma.item.findMany({
    where: {
      businessId: business.id,
      OR: [
        { name: { contains: q, mode: 'insensitive' } },
        { hsnCode: { startsWith: q } },
        { barcode: q },
      ],
    },
    take: limit,
    orderBy: { name: 'asc' },
    select: {
      id: true,
      name: true,
      hsnCode: true,
      barcode: true,
      unit: true,
      packUnit: true,
      packSize: true,
      packPrice: true,
      salePrice: true,
      gstRatePct: true,
      stockQty: true,
    },
  })

  return NextResponse.json(
    items.map((item) => ({
      id: item.id,
      name: item.name,
      hsnCode: item.hsnCode ?? null,
      barcode: item.barcode ?? null,
      unit: item.unit,
      ...packFields(item),
      salePrice: String(item.salePrice),
      gstRatePct: String(item.gstRatePct),
      stockQty: String(item.stockQty),
    })),
  )
}
