import { requireOwnerBusiness } from '@/lib/roles'
import { buildFullExport } from '@/lib/export'
import { audit } from '@/lib/audit'
import { todayISTString } from '@/lib/dates'

/** GET /api/export — the owner's whole business as one Excel workbook. */
export async function GET() {
  const { business, userId } = await requireOwnerBusiness()
  const { file, counts } = await buildFullExport(business.id)

  await audit({
    businessId: business.id,
    userId,
    action: 'data.export',
    entity: 'Business',
    entityId: business.id,
    summary: `Downloaded a full export (${counts['Invoices']} invoices, ${counts['Items']} items, ${counts['Parties']} parties)`,
  })

  const name = business.name.replace(/[^A-Za-z0-9\-_ ]/g, '').trim().replace(/\s+/g, '-') || 'business'
  return new Response(new Uint8Array(file), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${name}-data-${todayISTString()}.xlsx"`,
      'Cache-Control': 'no-store',
    },
  })
}
