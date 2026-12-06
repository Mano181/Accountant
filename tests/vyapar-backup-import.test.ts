import 'dotenv/config'
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { makeVyb, FIXTURE_GSTIN } from './vyb-fixture'

vi.mock('next/cache', () => ({ revalidatePath: () => {}, revalidateTag: () => {} }))
const redirects: string[] = []
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { redirects.push(url); throw new Error('NEXT_REDIRECT') },
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
}))

const ctx = { businessId: '', role: 'OWNER' as 'OWNER' | 'STAFF' }
vi.mock('@/lib/tenant', () => ({
  requireBusiness: async () => ({
    userId: 'test-user', role: ctx.role,
    business: { id: ctx.businessId, name: 'VB Biz', stateCode: '33', invoicePrefix: 'VB-', nonGstPrefix: 'VBN-', lockedThrough: null },
  }),
}))

const { prisma } = await import('@/lib/db')
const act = await import('@/app/(app)/settings/vyapar-import/actions')
const { verifyLedger } = await import('@/lib/ledger')
const { totalReceivable, totalPayable } = await import('@/lib/balances')
const { balanceSheet } = await import('@/lib/reports')
const { cutoverCheck } = await import('@/lib/vyapar-cutover')

let vyb: Uint8Array
const form = (o: { mode?: string; file?: Uint8Array | null } = {}) => {
  const f = new FormData()
  const bytes = o.file === undefined ? vyb : o.file
  if (bytes) f.set('backupFile', new File([new Uint8Array(bytes)], 'x.vyb'))
  f.set('cutOver', '2031-04-01')
  f.set('existingMode', o.mode ?? 'skip')
  f.set('accounts', '[]')
  return f
}
const idle = { status: 'idle' } as const
async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try { return await fn() } catch (e) { if (e instanceof Error && e.message === 'NEXT_REDIRECT') return undefined; throw e }
}

let bizId = '', otherId = ''
beforeAll(async () => {
  vyb = await makeVyb()
  bizId = (await prisma.business.create({ data: { name: 'VB Biz', stateCode: '33' } })).id
  otherId = (await prisma.business.create({ data: { name: 'VB Other', stateCode: '33' } })).id
  ctx.businessId = bizId
  await prisma.party.create({ data: { businessId: otherId, name: 'Party B', type: 'SUPPLIER', openingBalance: '77' } })
})
afterAll(async () => { await prisma.business.deleteMany({ where: { id: { in: [bizId, otherId] } } }) })

describe('Vyapar backup import', () => {
  it('previews the backup without writing anything', async () => {
    const p = await act.previewVyaparAction(idle, form())
    expect(p.status).toBe('preview')
    expect(p.parties).toHaveLength(5)
    expect(p.items).toHaveLength(6)
    expect(p.partyTotals).toMatchObject({ receivable: '1300.00', payable: '2150.00' })
    expect(p.backup).toMatchObject({ firmName: 'Test Firm', rangeFrom: '2026-04-01', rangeTo: '2026-06-30', customers: 2, suppliers: 2, both: 1, vyaparStockValue: '220.00', cashOpening: '100.50' })
    expect(p.backup!.daysOld).toBeGreaterThan(0)
    expect(p.backup!.loans).toEqual([{ name: 'Loan 1', opening: '5000.00' }])
    expect(await prisma.party.count({ where: { businessId: bizId } })).toBe(0)
  })

  it('refuses a bad backup with a clear message', async () => {
    const p = await act.previewVyaparAction(idle, form({ file: new Uint8Array([80, 75, 3, 4, 0, 0]) }))
    expect(p.status).toBe('error')
    const q = await act.previewVyaparAction(idle, form({ file: await makeVyb({ userVersion: 7 }) }))
    expect(q.message).toMatch(/unsupported Vyapar version/)
  })

  it('imports parties and items with their details; the ledger and balance sheet are clean', async () => {
    const r = await act.importVyaparAction(idle, form())
    expect(r.status).toBe('done')
    expect(r.parties).toEqual({ created: 5, updated: 0, skipped: 0 })
    expect(r.items).toEqual({ created: 6, updated: 0, skipped: 0 })

    const a = await prisma.party.findFirstOrThrow({ where: { businessId: bizId, name: 'Party A' } })
    expect(a).toMatchObject({ type: 'CUSTOMER', phone: '9876543210', gstin: FIXTURE_GSTIN, stateCode: '33' })
    expect(Number(a.creditLimit)).toBe(5000)
    expect(Number(a.openingBalance)).toBe(1000)
    const c = await prisma.party.findFirstOrThrow({ where: { businessId: bizId, name: 'Party C' } })
    expect(c.type).toBe('BOTH')
    expect((await totalReceivable(bizId)).toNumber()).toBe(1300)
    expect((await totalPayable(bizId)).toNumber()).toBe(2150)
    const sum = await prisma.party.aggregate({ where: { businessId: bizId }, _sum: { openingBalance: true } })
    expect(Number(sum._sum.openingBalance)).toBe(1300 + 2150)

    const x = await prisma.item.findFirstOrThrow({ where: { businessId: bizId, name: 'Item X' } })
    expect(x).toMatchObject({ hsnCode: '8536', unit: 'PCS', category: 'Cat 1' })
    expect(x.stockQty.toString()).toBe('10')
    expect(x.stockValue.toString()).toBe('200')
    expect(x.avgCost?.toString()).toBe('20')
    expect(Number(x.wholesalePrice)).toBe(45)
    expect(Number(x.gstRatePct)).toBe(18)
    expect(Number(x.lowStockAt)).toBe(3)
    const w = await prisma.item.findFirstOrThrow({ where: { businessId: bizId, name: 'Item W' } })
    expect(Number(w.salePrice)).toBe(200)
    expect(w.stockValue.toString()).toBe('400')
    const agg = await prisma.item.aggregate({ where: { businessId: bizId }, _sum: { stockValue: true, stockQty: true } })
    expect(Number(agg._sum.stockValue)).toBe(620)
    expect(Number(agg._sum.stockQty)).toBe(21) // negative stock loads as 0

    expect(await prisma.journalEntry.count({ where: { businessId: bizId, sourceType: 'PARTY_OPEN' } })).toBe(4)
    expect(await prisma.journalEntry.count({ where: { businessId: bizId, sourceType: 'STOCK_MOVE' } })).toBe(3) // the no-cost item's zero-value opening posts nothing
    expect(await verifyLedger(bizId)).toEqual([])
    for (const d of ['2031-03-01', '2031-04-01', '2031-04-02', '2032-01-01']) {
      expect((await balanceSheet(bizId, new Date(`${d}T00:00:00Z`))).difference.toNumber()).toBe(0)
    }
  })

  it('audits with the source and the cut-over check uses the backup totals', async () => {
    const logs = await prisma.auditLog.findMany({ where: { businessId: bizId, action: 'vyapar.import' } })
    expect(logs).toHaveLength(1)
    expect(logs[0].summary).toContain('source vyb')
    const c = await cutoverCheck(bizId)
    expect(c.vyapar).toMatchObject({ receivable: '1300.00', payable: '2150.00', stockValue: '220.00' })
    expect(c.app).toMatchObject({ receivable: '1300.00', payable: '2150.00', stockValue: '620.00' })
    expect(c.ledgerProblems).toBe(0)
    expect(c.balanced).toBe(true)
  })

  it('is idempotent', async () => {
    const r = await act.importVyaparAction(idle, form())
    expect(r.parties).toEqual({ created: 0, updated: 0, skipped: 5 })
    expect(r.items).toEqual({ created: 0, updated: 0, skipped: 6 })
    const again = await act.importVyaparAction(idle, form({ mode: 'update' }))
    expect(again.parties).toEqual({ created: 0, updated: 0, skipped: 5 })
    expect(await prisma.party.count({ where: { businessId: bizId } })).toBe(5)
    expect(await prisma.item.count({ where: { businessId: bizId } })).toBe(6)
    expect(await verifyLedger(bizId)).toEqual([])
  })

  it('refuses staff and leaves other businesses untouched', async () => {
    ctx.role = 'STAFF'
    redirects.length = 0
    expect(await run(() => act.importVyaparAction(idle, form({ mode: 'update' })))).toBeUndefined()
    expect(await run(() => act.previewVyaparAction(idle, form()))).toBeUndefined()
    expect(redirects).toEqual(['/dashboard?error=owner-only', '/dashboard?error=owner-only'])
    ctx.role = 'OWNER'
    const other = await prisma.party.findMany({ where: { businessId: otherId } })
    expect(other).toHaveLength(1)
    expect(Number(other[0].openingBalance)).toBe(77)
    expect(await prisma.item.count({ where: { businessId: otherId } })).toBe(0)
  })
})
