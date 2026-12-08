/**
 * Pure logic for the Backups page, the dashboard banner and the download route.
 * The status file is written by scripts/backup-prod.sh; nothing here touches the disk.
 */

export interface BackupStatus {
  lastRunAt?: string | null
  lastLocalAt?: string | null
  lastLocalFile?: string | null
  lastLocalBytes?: number | null
  lastOffsiteAt?: string | null
  lastOffsiteOk?: boolean | null
  lastOffsiteError?: string | null
  lastRestoreTestAt?: string | null
  lastRestoreTestOk?: boolean | null
}

export type BackupLevel = 'ok' | 'amber' | 'red'

export const AMBER_AFTER_HOURS = 36
export const RED_AFTER_HOURS = 72

/** daily-accountant-20261208.dump, weekly-accountant-202649.dump, manual-accountant-….dump */
const BACKUP_FILE = /^(daily|weekly|manual)-[A-Za-z0-9_]{1,63}-[0-9]{4,14}\.dump$/

/** Only plain file names of our own dumps may be listed or served: no slashes, no dots, no encrypted copies. */
export function isBackupFileName(name: string): boolean {
  return BACKUP_FILE.test(name)
}

/** The newest of the given files that passes the name guard. */
export function newestBackupFile<T extends { name: string; mtimeMs: number }>(files: T[]): T | null {
  const ok = files.filter((f) => isBackupFileName(f.name))
  return ok.length ? ok.reduce((a, b) => (b.mtimeMs > a.mtimeMs ? b : a)) : null
}

/** Parse the status file's text; null when it is missing, empty or not an object. */
export function parseBackupStatus(text: string | null): BackupStatus | null {
  if (!text) return null
  try {
    const v: unknown = JSON.parse(text)
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as BackupStatus) : null
  } catch {
    return null
  }
}

function hoursSince(iso: string | null | undefined, now: Date): number | null {
  if (!iso) return null
  const t = Date.parse(iso)
  return Number.isNaN(t) ? null : Math.max(0, (now.getTime() - t) / 3_600_000)
}

export interface BackupHealth {
  level: BackupLevel
  /** Plain-language reasons, worst first; empty when everything is fine. */
  reasons: string[]
  hoursSinceLocal: number | null
  hoursSinceOffsite: number | null
}

/** Green / amber (older than 36 h) / red (older than 72 h, no backup at all, or the upload is failing). */
export function backupHealth(status: BackupStatus, now: Date = new Date()): BackupHealth {
  const reasons: string[] = []
  let level: BackupLevel = 'ok'
  const raise = (to: BackupLevel, why: string) => {
    if (to === 'red' || level === 'ok') level = to
    reasons.push(why)
  }

  const local = hoursSince(status.lastLocalAt, now)
  if (local === null) raise('red', 'No backup has been made yet.')
  else if (local > RED_AFTER_HOURS) raise('red', `The last backup on the server is ${Math.floor(local)} hours old.`)
  else if (local > AMBER_AFTER_HOURS) raise('amber', `The last backup on the server is ${Math.floor(local)} hours old.`)

  const off = hoursSince(status.lastOffsiteAt, now)
  if (status.lastOffsiteOk === false) {
    raise('red', `The off-site copy is failing${status.lastOffsiteError ? `: ${status.lastOffsiteError}` : '.'}`)
  } else if (off === null) {
    raise('red', 'No backup has reached the off-site storage yet.')
  } else if (off > RED_AFTER_HOURS) {
    raise('red', `The last off-site copy is ${Math.floor(off)} hours old.`)
  } else if (off > AMBER_AFTER_HOURS) {
    raise('amber', `The last off-site copy is ${Math.floor(off)} hours old.`)
  }

  if (status.lastRestoreTestOk === false) raise('amber', 'The weekly restore test failed.')

  return { level, reasons, hoursSinceLocal: local, hoursSinceOffsite: off }
}
