import { requireOwnerBusiness } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { money } from '@/lib/gst'
import { csvDownload, dateRangeFilter, statusParam } from '@/lib/csv'
import { todayISTString } from '@/lib/dates'

export async function GET(req: Request) {
  const { business } = await requireOwnerBusiness()
  const { searchParams } = new URL(req.url)
  const status = statusParam(searchParams.get('status'))
  const q = searchParams.get('q')

  const purchases = await prisma.purchase.findMany({
    where: {
      businessId: business.id,
      ...dateRangeFilter(searchParams),
      ...(status ? { status } : {}),
      ...(q ? { OR: [{ billNo: { contains: q, mode: 'insensitive' } }, { party: { name: { contains: q, mode: 'insensitive' } } }] } : {}),
    },
    include: { party: { select: { name: true } } },
    orderBy: { date: 'desc' },
  })

  return csvDownload(
    `purchases-${todayISTString()}.csv`,
    ['Bill No', 'Date', 'Supplier', 'Subtotal', 'Tax', 'Total', 'Status', 'Due Date'],
    purchases.map((p) => [
      p.billNo,
      p.date.toISOString().slice(0, 10),
      p.party?.name ?? '',
      money(p.subTotal).toFixed(2),
      money(p.cgstAmt).plus(money(p.sgstAmt)).plus(money(p.igstAmt)).toFixed(2),
      money(p.total).toFixed(2),
      p.status,
      p.dueDate?.toISOString().slice(0, 10) ?? '',
    ]),
  )
}
