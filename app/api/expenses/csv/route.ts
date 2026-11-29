import { requireOwnerBusiness } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { money } from '@/lib/gst'
import { csvDownload, dateRangeFilter } from '@/lib/csv'
import { todayISTString } from '@/lib/dates'
import { EXPENSE_CATEGORIES } from '@/lib/schemas/expense'

export async function GET(req: Request) {
  const { business } = await requireOwnerBusiness()
  const { searchParams } = new URL(req.url)
  const q = searchParams.get('q')
  const category = EXPENSE_CATEGORIES.find((c) => c === searchParams.get('status'))

  const expenses = await prisma.expense.findMany({
    where: {
      businessId: business.id,
      ...dateRangeFilter(searchParams),
      ...(category ? { category } : {}),
      ...(q ? { OR: [{ note: { contains: q, mode: 'insensitive' as const } }, { category: { contains: q, mode: 'insensitive' as const } }] } : {}),
    },
    orderBy: { date: 'desc' },
  })

  return csvDownload(
    `expenses-${todayISTString()}.csv`,
    ['Date', 'Category', 'Description', 'Amount'],
    expenses.map((e) => [
      e.date.toISOString().slice(0, 10),
      e.category,
      e.note ?? '',
      money(e.amount).toFixed(2),
    ]),
  )
}
