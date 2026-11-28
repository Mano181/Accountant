import { requireOwnerBusiness } from '@/lib/roles'
import { MONTH_PATTERN, gstr1Rows, gstr1Csv } from '@/lib/gstr1'
import { SECTION_KEYS, gstr1Return, gstr1SectionCsv, gstr1Workbook, type SectionKey } from '@/lib/gstr1-return'

/**
 * GET /api/reports/gstr1?month=YYYY-MM
 *   &format=xlsx                 the whole return, one sheet per table (offline-tool layout)
 *   &format=csv&section=b2b|...  one table as CSV
 *   (no format)                  the original B2B/B2CS CSV
 */
export async function GET(req: Request) {
  const { business } = await requireOwnerBusiness()
  const { searchParams } = new URL(req.url)
  const month = searchParams.get('month') ?? ''
  const format = searchParams.get('format')

  if (!MONTH_PATTERN.test(month)) {
    return new Response('Use ?month=YYYY-MM', { status: 400 })
  }

  if (format === 'xlsx') {
    const body = gstr1Workbook(await gstr1Return(business.id, month))
    return new Response(new Uint8Array(body), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="gstr1-${month}.xlsx"`,
        'Cache-Control': 'no-store',
      },
    })
  }

  if (format === 'csv') {
    const section = searchParams.get('section') as SectionKey | null
    if (!section || !SECTION_KEYS.includes(section)) {
      return new Response(`Use &section=${SECTION_KEYS.join('|')}`, { status: 400 })
    }
    const ret = await gstr1Return(business.id, month)
    return new Response(gstr1SectionCsv(ret[section]), {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="gstr1-${month}-${section}.csv"`,
        'Cache-Control': 'no-store',
      },
    })
  }

  const csv = gstr1Csv(await gstr1Rows(business.id, month))
  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="gstr1-${month}.csv"`,
      'Cache-Control': 'no-store',
    },
  })
}
