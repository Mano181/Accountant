import { requireOwnerBusiness } from '@/lib/roles'
import { MONTH_PATTERN, gstr1Rows, gstr1Csv } from '@/lib/gstr1'

export async function GET(req: Request) {
  const { business } = await requireOwnerBusiness()
  const { searchParams } = new URL(req.url)
  const month = searchParams.get('month') ?? ''

  if (!MONTH_PATTERN.test(month)) {
    return new Response('Use ?month=YYYY-MM', { status: 400 })
  }

  const rows = await gstr1Rows(business.id, month)
  const csv = gstr1Csv(rows)

  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="gstr1-${month}.csv"`,
      'Cache-Control': 'no-store',
    },
  })
}
