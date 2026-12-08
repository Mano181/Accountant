import { readFile, readdir, lstat } from 'node:fs/promises'
import path from 'node:path'
import { parseBackupStatus, newestBackupFile, type BackupStatus } from './backup-status'

/** Where the backup service writes status.json (the backups volume, mounted read-only into the app). */
export function backupStatusPath(): string {
  return process.env.BACKUP_STATUS_PATH || '/backups/status.json'
}

/** The status file, or null when backups are not set up (always the case in the dev stack). */
export async function readBackupStatus(): Promise<BackupStatus | null> {
  try {
    return parseBackupStatus(await readFile(backupStatusPath(), 'utf8'))
  } catch {
    return null
  }
}

/** The newest dump in the backups directory, with its absolute path; only files that pass the name guard. */
export async function latestBackupFile(): Promise<{ name: string; path: string; size: number; mtimeMs: number } | null> {
  const dir = path.dirname(backupStatusPath())
  let names: string[]
  try {
    names = await readdir(dir)
  } catch {
    return null
  }
  const files: { name: string; size: number; mtimeMs: number }[] = []
  for (const name of names) {
    try {
      const s = await lstat(path.join(dir, name))
      if (s.isFile()) files.push({ name, size: s.size, mtimeMs: s.mtimeMs })
    } catch {
      /* removed while listing */
    }
  }
  const newest = newestBackupFile(files)
  return newest ? { ...newest, path: path.join(dir, newest.name) } : null
}
