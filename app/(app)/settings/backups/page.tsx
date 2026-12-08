import Link from 'next/link'
import { requireOwnerBusiness } from '@/lib/roles'
import { readBackupStatus } from '@/lib/backup-store'
import { backupHealth, AMBER_AFTER_HOURS, RED_AFTER_HOURS } from '@/lib/backup-status'
import { PageHeader, Card, CardHeader, Badge, EmptyState, buttonVariants } from '@/components/ui'
import { cn } from '@/lib/utils'
import { Download } from 'lucide-react'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Backups — Accountant' }
export const dynamic = 'force-dynamic'

const when = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : 'Never'

const size = (bytes?: number | null) => (bytes == null ? '—' : `${(bytes / 1_048_576).toFixed(1)} MB`)

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
      <span className="text-muted">{label}</span>
      <span className="flex flex-wrap items-center gap-2 text-right font-medium">{children}</span>
    </div>
  )
}

export default async function BackupsPage() {
  await requireOwnerBusiness()
  const status = await readBackupStatus()

  if (!status) {
    return (
      <div className="grid max-w-3xl gap-6">
        <PageHeader title="Backups" description="Nightly copies of your books, kept off the server." />
        <Card>
          <EmptyState
            title="Backups not configured"
            description="This copy of the app is not running the backup service, or it has not made its first backup yet. Setup steps are in DEPLOY.md."
          />
        </Card>
      </div>
    )
  }

  const health = backupHealth(status)
  const tone = health.level === 'ok' ? 'positive' : health.level === 'amber' ? 'warning' : 'danger'
  const label = health.level === 'ok' ? 'All good' : health.level === 'amber' ? 'Needs a look' : 'Problem'

  return (
    <div className="grid max-w-3xl gap-6">
      <PageHeader title="Backups" description="Nightly copies of your books, encrypted and kept off the server." />

      <Card>
        <CardHeader
          title="Status"
          action={<Badge tone={tone}>{label}</Badge>}
          description={`Amber after ${AMBER_AFTER_HOURS} hours without a backup, red after ${RED_AFTER_HOURS}, or whenever the off-site copy is failing.`}
        />
        {health.reasons.length > 0 && (
          <ul className="list-disc space-y-1 px-8 py-3 text-sm">
            {health.reasons.map((r) => <li key={r}>{r}</li>)}
          </ul>
        )}
        <div className="divide-y divide-line">
          <Row label="Last backup on the server">
            {when(status.lastLocalAt)}
            <span className="text-xs font-normal text-muted">{size(status.lastLocalBytes)}</span>
          </Row>
          <Row label="Last copy to off-site storage">
            {when(status.lastOffsiteAt)}
            <Badge tone={status.lastOffsiteOk === false ? 'danger' : status.lastOffsiteOk ? 'positive' : 'neutral'}>
              {status.lastOffsiteOk === false ? 'Failed' : status.lastOffsiteOk ? 'OK' : 'Not yet'}
            </Badge>
          </Row>
          {status.lastOffsiteOk === false && status.lastOffsiteError && (
            <p className="px-4 py-3 text-sm text-danger">{status.lastOffsiteError}</p>
          )}
          <Row label="Last restore test (weekly)">
            {when(status.lastRestoreTestAt)}
            {status.lastRestoreTestAt && (
              <Badge tone={status.lastRestoreTestOk ? 'positive' : 'danger'}>{status.lastRestoreTestOk ? 'Passed' : 'Failed'}</Badge>
            )}
          </Row>
          <Row label="Last check by the backup service">{when(status.lastRunAt)}</Row>
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Download a backup"
          description="The newest backup on the server, as a database dump. Keep it somewhere safe; it holds all your business data."
        />
        <div className="flex flex-wrap items-center gap-3 px-4 py-3">
          <a href="/api/backups/latest" className={cn(buttonVariants({ variant: 'secondary' }))}>
            <Download className="h-4 w-4" aria-hidden="true" />
            Download latest backup
          </a>
          <Link href="/activity" className="text-sm text-brand hover:underline">Downloads are recorded in Activity</Link>
        </div>
      </Card>
    </div>
  )
}
