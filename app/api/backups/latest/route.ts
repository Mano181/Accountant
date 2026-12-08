export const runtime = 'nodejs'

import { createReadStream } from 'node:fs'
import { Readable } from 'node:stream'
import { requireOwnerBusiness } from '@/lib/roles'
import { latestBackupFile } from '@/lib/backup-store'
import { audit } from '@/lib/audit'

/** GET /api/backups/latest — the newest local database dump, streamed. Owner only. */
export async function GET() {
  const { business, userId } = await requireOwnerBusiness()
  const file = await latestBackupFile()
  if (!file) return new Response('No backup found', { status: 404 })

  await audit({
    businessId: business.id,
    userId,
    action: 'backup.download',
    entity: 'Backup',
    entityId: file.name,
    summary: `Downloaded backup ${file.name} (${(file.size / 1_048_576).toFixed(1)} MB)`,
  })

  return new Response(Readable.toWeb(createReadStream(file.path)) as ReadableStream, {
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(file.size),
      'Content-Disposition': `attachment; filename="${file.name}"`,
      'Cache-Control': 'no-store',
    },
  })
}
