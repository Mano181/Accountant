import { describe, it, expect } from 'vitest'
import { backupHealth, isBackupFileName, newestBackupFile, parseBackupStatus } from './backup-status'

const now = new Date('2026-12-08T12:00:00Z')
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString()
const good = (h: number) => ({ lastLocalAt: hoursAgo(h), lastOffsiteAt: hoursAgo(h), lastOffsiteOk: true })

describe('backupHealth', () => {
  it('is ok for a fresh backup that reached off-site', () => {
    expect(backupHealth(good(5), now)).toMatchObject({ level: 'ok', reasons: [] })
  })
  it('turns amber after 36 hours and red after 72', () => {
    expect(backupHealth(good(36.5), now).level).toBe('amber')
    expect(backupHealth(good(35), now).level).toBe('ok')
    expect(backupHealth(good(73), now).level).toBe('red')
    expect(backupHealth(good(50), now).hoursSinceLocal).toBeCloseTo(50)
  })
  it('is red when the upload is failing, with the reason', () => {
    const h = backupHealth({ ...good(2), lastOffsiteOk: false, lastOffsiteError: 'quota exceeded' }, now)
    expect(h.level).toBe('red')
    expect(h.reasons.join(' ')).toContain('quota exceeded')
  })
  it('is red with no backup, or none off-site', () => {
    expect(backupHealth({}, now).level).toBe('red')
    expect(backupHealth({ lastLocalAt: hoursAgo(1) }, now).level).toBe('red')
  })
  it('is amber when the restore test failed, and red still wins over amber', () => {
    expect(backupHealth({ ...good(2), lastRestoreTestOk: false }, now).level).toBe('amber')
    expect(backupHealth({ lastLocalAt: hoursAgo(40), lastOffsiteAt: hoursAgo(80), lastOffsiteOk: true }, now).level).toBe('red')
  })
  it('treats an unparseable time as missing', () => {
    expect(backupHealth({ ...good(1), lastLocalAt: 'garbage' }, now).level).toBe('red')
  })
})

describe('parseBackupStatus', () => {
  it('returns null for missing, broken or non-object content', () => {
    expect(parseBackupStatus(null)).toBeNull()
    expect(parseBackupStatus('')).toBeNull()
    expect(parseBackupStatus('{oops')).toBeNull()
    expect(parseBackupStatus('[1]')).toBeNull()
    expect(parseBackupStatus('{"lastRunAt":"x"}')).toEqual({ lastRunAt: 'x' })
  })
})

describe('isBackupFileName', () => {
  it('accepts only our own dump names', () => {
    expect(isBackupFileName('daily-accountant-20261208.dump')).toBe(true)
    expect(isBackupFileName('weekly-accountant_dev-202649.dump')).toBe(true)
    expect(isBackupFileName('manual-accountant-20261208-101500.dump')).toBe(false)
    for (const bad of [
      '../daily-accountant-20261208.dump',
      'a/daily-accountant-20261208.dump',
      'daily-accountant-20261208.dump.age',
      'daily-accountant-20261208.dump.tmp',
      'status.json',
      'daily-..-20261208.dump',
      '/etc/passwd',
      'daily-accountant-20261208.dump\n',
      '',
    ]) expect(isBackupFileName(bad), bad).toBe(false)
  })
})

describe('newestBackupFile', () => {
  it('picks the most recently modified file that passes the guard', () => {
    const files = [
      { name: 'daily-a-20261201.dump', mtimeMs: 1 },
      { name: 'daily-a-20261207.dump', mtimeMs: 7 },
      { name: 'status.json', mtimeMs: 99 },
      { name: 'x.dump', mtimeMs: 100 },
    ]
    expect(newestBackupFile(files)?.name).toBe('daily-a-20261207.dump')
    expect(newestBackupFile([])).toBeNull()
  })
})
