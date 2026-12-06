import { requireOwnerBusiness } from '@/lib/roles'
import { stockFiltersFromParams, stockReport, stockReportWorkbook } from '@/lib/stock-report'
import { todayISTString } from '@/lib/dates'

/**
 * GET /api/reports/stock?format=xlsx — the stock summary as Excel, with the same filters as the
 * page (?q= &category= &show=instock|negative &low=1 &sort=name|qty|value &dir=asc|desc). Owner only.
 */
export async function GET(req: Request) {
  const { business } = await requireOwnerBusiness()
  const { searchParams } = new URL(req.url)
  const body = stockReportWorkbook(await stockReport(business.id, stockFiltersFromParams(searchParams)))
  return new Response(new Uint8Array(body), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="stock-summary-${todayISTString()}.xlsx"`,
      'Cache-Control': 'no-store',
    },
  })
}
