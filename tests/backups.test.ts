import 'dotenv/config'
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { readFileSync, mkdtempSync, writeFileSync, symlinkSync, mkdirSync, rmSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

vi.mock('next/cache', () => ({ revalidatePath: () => {}, revalidateTag: () => {} }))
vi.mock('next/navigation', () => ({
  redirect: () => { throw new Error('NEXT_REDIRECT') },
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
}))

const ctx = { businessId: '', role: 'OWNER' as 'OWNER' | 'STAFF' }
vi.mock('@/lib/tenant', () => ({
  requireBusiness: async () => ({
    userId: 'test-user', role: ctx.role,
    business: { id: ctx.businessId, name: 'Backup Biz', stateCode: '33', lockedThrough: null },
  }),
}))

const dir = mkdtempSync(path.join(tmpdir(), 'acct-backups-'))
process.env.BACKUP_STATUS_PATH = path.join(dir, 'status.json')

// the page is JSX; vitest compiles it with the classic runtime
;(globalThis as { React?: unknown }).React = await import('react')

const { prisma } = await import('@/lib/db')
const store = await import('@/lib/backup-store')
const route = await import('@/app/api/backups/latest/route')
const page = (await import('@/app/(app)/settings/backups/page')).default

async function refused<T>(fn: () => Promise<T>) {
  try { await fn() } catch (e) { return e instanceof Error && e.message === 'NEXT_REDIRECT' }
  return false
}
const put = (name: string, body: string, ageSeconds = 0) => {
  const f = path.join(dir, name)
  writeFileSync(f, body)
  const t = new Date(Date.now() - ageSeconds * 1000)
  utimesSync(f, t, t)
}

let bizA = ''
let bizB = ''
beforeAll(async () => {
  bizA = (await prisma.business.create({ data: { name: 'Backups A', stateCode: '33' } })).id
  bizB = (await prisma.business.create({ data: { name: 'Backups B', stateCode: '33' } })).id
  ctx.businessId = bizA
})
afterAll(async () => {
  await prisma.business.deleteMany({ where: { id: { in: [bizA, bizB] } } })
  await prisma.$disconnect()
  rmSync(dir, { recursive: true, force: true })
})

describe('backup status helper', () => {
  it('returns null when the status file is missing (dev, not configured)', async () => {
    expect(await store.readBackupStatus()).toBeNull()
    expect(await store.latestBackupFile()).toBeNull()
  })

  it('reads the status file once it exists', async () => {
    writeFileSync(process.env.BACKUP_STATUS_PATH!, JSON.stringify({ lastLocalAt: '2026-12-08T00:00:00Z', lastOffsiteOk: true }))
    expect(await store.readBackupStatus()).toMatchObject({ lastOffsiteOk: true })
  })
})

describe('Backups page', () => {
  it('renders for the owner, with or without a status file, and refuses staff', async () => {
    ctx.role = 'OWNER'
    expect(await page()).toBeTruthy()
    const statusFile = process.env.BACKUP_STATUS_PATH!
    const saved = readFileSync(statusFile)
    rmSync(statusFile)
    expect(JSON.stringify(await page())).toContain('Backups not configured')
    writeFileSync(statusFile, saved)
    ctx.role = 'STAFF'
    expect(await refused(() => page())).toBe(true)
    ctx.role = 'OWNER'
  })
})

describe('GET /api/backups/latest', () => {
  it('serves the newest dump with a download header and audits it', async () => {
    put('daily-accountant-20261206.dump', 'old', 7200)
    put('daily-accountant-20261207.dump', 'newest-dump-bytes', 60)
    put('daily-accountant-20261208.dump.age', 'encrypted copy is never served')
    put('status.tmp', 'x')
    const res = await route.GET()
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Disposition')).toBe('attachment; filename="daily-accountant-20261207.dump"')
    expect(await res.text()).toBe('newest-dump-bytes')
    const log = await prisma.auditLog.findFirst({ where: { businessId: bizA, action: 'backup.download' } })
    expect(log?.summary).toContain('daily-accountant-20261207.dump')
  })

  it('refuses staff and writes no audit entry for them', async () => {
    ctx.role = 'STAFF'
    expect(await refused(() => route.GET())).toBe(true)
    ctx.role = 'OWNER'
    expect(await prisma.auditLog.count({ where: { businessId: bizA, action: 'backup.download' } })).toBe(1)
  })

  it('is unaffected by which business is active (backups are server-wide, the audit goes to the active one)', async () => {
    ctx.businessId = bizB
    const res = await route.GET()
    expect(res.status).toBe(200)
    await res.arrayBuffer()
    expect(await prisma.auditLog.count({ where: { businessId: bizB, action: 'backup.download' } })).toBe(1)
    expect(await prisma.auditLog.count({ where: { businessId: bizA, action: 'backup.download' } })).toBe(1)
    ctx.businessId = bizA
  })

  it('never serves files outside the backup naming pattern, including symlinks', async () => {
    const outside = mkdtempSync(path.join(tmpdir(), 'acct-outside-'))
    writeFileSync(path.join(outside, 'secret.txt'), 'top secret')
    symlinkSync(path.join(outside, 'secret.txt'), path.join(dir, 'daily-evil-20261209.dump'))
    mkdirSync(path.join(dir, 'weekly-dir-202650.dump'))
    put('..%2f..%2fetc%2fpasswd', 'x')
    const found = await store.latestBackupFile()
    expect(found?.name).toBe('daily-accountant-20261207.dump')
    const res = await route.GET()
    expect(await res.text()).not.toContain('top secret')
    rmSync(outside, { recursive: true, force: true })
  })

  it('returns 404 when there is no dump', async () => {
    for (const n of ['daily-accountant-20261206.dump', 'daily-accountant-20261207.dump']) rmSync(path.join(dir, n))
    const res = await route.GET()
    expect(res.status).toBe(404)
  })
})
