import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { formatINR } from '@/lib/gst'

export async function GET(req: Request) {
  const { business } = await requireBusiness()
  const { searchParams } = new URL(req.url)
  const from = searchParams.get('from')
  const to = searchParams.get('to')
  const status = searchParams.get('status')
  const q = searchParams.get('q')

  const purchases = await prisma.purchase.findMany({
    where: {
      businessId: business.id,
      ...(from || to ? { date: { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lte: new Date(to) } : {}) } } : {}),
      ...(status ? { status: status as 'UNPAID' | 'PARTIAL' | 'PAID' | 'CANCELLED' } : {}),
      ...(q ? { OR: [{ billNo: { contains: q, mode: 'insensitive' } }, { party: { name: { contains: q, mode: 'insensitive' } } }] } : {}),
    },
    include: { party: { select: { name: true } } },
    orderBy: { date: 'desc' },
  })

  const header = 'Bill No,Date,Supplier,Subtotal,Tax,Total,Status,Due Date'
  const rows = purchases.map((p) => {
    const date = p.date.toISOString().slice(0, 10)
    const dueDate = p.dueDate?.toISOString().slice(0, 10) ?? ''
    const party = `"${(p.party?.name ?? '').replace(/"/g, '""')}"`
    return `${p.billNo},${date},${party},${formatINR(p.subTotal)},${formatINR(Number(p.total) - Number(p.subTotal))},${formatINR(p.total)},${p.status},${dueDate}`
  })

  const csv = [header, ...rows].join('\n')
  const filename = `purchases-${new Date().toISOString().slice(0, 10)}.csv`

  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    },
  })
}
