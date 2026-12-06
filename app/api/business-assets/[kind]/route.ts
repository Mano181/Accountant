export const runtime = 'nodejs'

import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'

/** GET /api/business-assets/logo|signature: the active business's own image, for the settings preview. */
export async function GET(_req: Request, props: { params: Promise<{ kind: string }> }) {
  const { kind } = await props.params
  const key = kind === 'logo' ? 'LOGO' : kind === 'signature' ? 'SIGNATURE' : null
  if (!key) return new Response('Not found', { status: 404 })

  const { business } = await requireBusiness()
  const asset = await prisma.businessAsset.findUnique({
    where: { businessId_kind: { businessId: business.id, kind: key } },
  })
  if (!asset) return new Response('Not found', { status: 404 })

  return new Response(Buffer.from(asset.data), {
    headers: {
      'Content-Type': asset.mime,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
