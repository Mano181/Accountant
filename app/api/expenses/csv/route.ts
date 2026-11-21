import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { formatINR } from '@/lib/gst'

export async function GET(req: Request) {
  const { business } = await requireBusiness()
  const { searchParams } = new URL(req.url)
  const from = searchParams.get('from')
  const to = searchParams.get('to')
  const q = searchParams.get('q')

  const expenses = await prisma.expense.findMany({
    where: {
      businessId: business.id,
      ...(from || to ? { date: { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lte: new Date(to) } : {}) } } : {}),
      ...(q ? { OR: [{ note: { contains: q, mode: 'insensitive' as const } }, { category: { contains: q, mode: 'insensitive' as const } }] } : {}),
    },
    orderBy: { date: 'desc' },
  })

  const header = 'Date,Category,Description,Amount'
  const rows = expenses.map((e) => {
    const date = e.date.toISOString().slice(0, 10)
    const desc = `"${(e.note ?? '').replace(/"/g, '""')}"`
    const cat = `"${(e.category).replace(/"/g, '""')}"`
    return `${date},${cat},${desc},${formatINR(e.amount)}`
  })

  const csv = [header, ...rows].join('\n')
  const filename = `expenses-${new Date().toISOString().slice(0, 10)}.csv`

  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    },
  })
}
