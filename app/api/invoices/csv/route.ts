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

  const invoices = await prisma.invoice.findMany({
    where: {
      businessId: business.id,
      ...(from || to ? { date: { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lte: new Date(to) } : {}) } } : {}),
      ...(status ? { status: status as 'UNPAID' | 'PARTIAL' | 'PAID' | 'CANCELLED' } : {}),
      ...(q ? { OR: [{ number: { contains: q, mode: 'insensitive' } }, { party: { name: { contains: q, mode: 'insensitive' } } }] } : {}),
    },
    include: { party: { select: { name: true } } },
    orderBy: { date: 'desc' },
  })

  const header = 'Number,Date,Customer,Subtotal,Tax,Total,Status,Due Date'
  const rows = invoices.map((inv) => {
    const date = inv.date.toISOString().slice(0, 10)
    const dueDate = inv.dueDate?.toISOString().slice(0, 10) ?? ''
    const party = `"${(inv.party?.name ?? '').replace(/"/g, '""')}"`
    return `${inv.number},${date},${party},${formatINR(inv.subTotal)},${formatINR(inv.total.toString() !== inv.subTotal.toString() ? Number(inv.total) - Number(inv.subTotal) : 0)},${formatINR(inv.total)},${inv.status},${dueDate}`
  })

  const csv = [header, ...rows].join('\n')
  const filename = `invoices-${new Date().toISOString().slice(0, 10)}.csv`

  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    },
  })
}
