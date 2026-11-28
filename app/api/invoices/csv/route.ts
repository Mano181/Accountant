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

  const invoices = await prisma.invoice.findMany({
    where: {
      businessId: business.id,
      ...dateRangeFilter(searchParams),
      ...(status ? { status } : {}),
      ...(q ? { OR: [{ number: { contains: q, mode: 'insensitive' } }, { party: { name: { contains: q, mode: 'insensitive' } } }] } : {}),
    },
    include: { party: { select: { name: true } } },
    orderBy: { date: 'desc' },
  })

  // Amounts are plain numbers (no Indian digit grouping), so a value never splits a column.
  return csvDownload(
    `invoices-${todayISTString()}.csv`,
    ['Number', 'Date', 'Customer', 'Subtotal', 'Tax', 'Total', 'Status', 'Due Date'],
    invoices.map((inv) => [
      inv.number,
      inv.date.toISOString().slice(0, 10),
      inv.party?.name ?? 'Walk-in Customer',
      money(inv.subTotal).toFixed(2),
      money(inv.cgstAmt).plus(money(inv.sgstAmt)).plus(money(inv.igstAmt)).toFixed(2),
      money(inv.total).toFixed(2),
      inv.status,
      inv.dueDate?.toISOString().slice(0, 10) ?? '',
    ]),
  )
}
