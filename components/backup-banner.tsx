import Link from 'next/link'
import { AlertTriangle } from 'lucide-react'
import { readBackupStatus } from '@/lib/backup-store'
import { backupHealth } from '@/lib/backup-status'

/** Owner-only warning when backups are late or failing. Renders nothing when they are fine or not set up (dev). */
export async function BackupBanner() {
  const status = await readBackupStatus()
  if (!status) return null
  const health = backupHealth(status)
  if (health.level === 'ok') return null

  const danger = health.level === 'red'
  const base = health.hoursSinceLocal === null
    ? 'No backup has been made yet.'
    : `Last successful backup was ${Math.floor(health.hoursSinceLocal)} hours ago.`
  const extra = health.reasons.filter((r) => !r.includes('on the server') && !r.startsWith('No backup has been')).join(' ')
  const message = extra ? `${base} ${extra}` : base
  return (
    <div
      role="alert"
      className={`flex flex-wrap items-center gap-2 rounded-lg px-4 py-3 text-sm ${danger ? 'bg-danger-tint text-danger' : 'bg-warning-tint text-warning'}`}
    >
      <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{message}</span>
      <Link href="/settings/backups" className="font-medium underline">Open Backups</Link>
    </div>
  )
}
