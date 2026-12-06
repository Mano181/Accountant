import 'dotenv/config'
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import * as XLSX from 'xlsx'

vi.mock('next/cache', () => ({ revalidatePath: () => {}, revalidateTag: () => {} }))
const redirects: string[] = []
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { redirects.push(url); throw new Error('NEXT_REDIRECT') },
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
}))

const ctx = { businessId: '', lockedThrough: null as Date | null, role: 'OWNER' as 'OWNER' | 'STAFF' }
vi.mock('@/lib/tenant', () => ({
  requireBusiness: async () => ({
    userId: 'test-user', role: ctx.role,
    business: { id: ctx.businessId, name: 'V2 Biz', stateCode: '33', invoicePrefix: 'V2-', nonGstPrefix: 'V2N-', lockedThrough: ctx.lockedThrough },
  }),
}))

const { prisma } = await import('@/lib/db')
const act = await import('@/app/(app)/settings/vyapar-import/actions')
const { verifyLedger } = await import('@/lib/ledger')
const { totalReceivable, totalPayable } = await import('@/lib/balances')
const { accountBalances } = await import('@/lib/accounts')
const { balanceSheet } = await import('@/lib/reports')
const { cutoverCheck } = await import('@/lib/vyapar-cutover')
const { parseVyaparParties, parseVyaparStock, parseCutoverSummary } = await import('@/lib/vyapar-import')

const book = (rows: unknown[][]) => {
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'S')
  return XLSX.write(wb, { type: 'buffer', bookType: 'biff8' }) as Buffer
}
const file = (buf: Buffer, name: string) => new File([new Uint8Array(buf)], name)
const partyBuf = book([
  ['Party Name', 'Address', 'GSTIN', 'Receivable Balance', 'Payable Balance'], [''],
  ['Party A', '', '', 1000, ''], ['Party B', '', '', '', -2000], ['Party C', '', '', 0, ''], ['Party D', '', '', '500', ''],
])
const stockBuf = book([
  ['SL No.', 'Item Name', 'Opening Quantity', 'Quantity In', 'Quantity Out', 'Closing Quantity', 'Stock Value'],
  [1, 'Item A', '0', '5', '0', '5', ''], [2, 'Item X', '0', '10', '0', '10', '200'],
  [3, 'Item Y', '0', '0', '2', '-2', ''], [4, 'Item Z', '0', '0', '0', '0', ''],
])
const ACCOUNTS = JSON.stringify([{ name: 'V2 Cash', type: 'CASH', amount: '3,000' }, { name: 'V2 Bank', type: 'BANK', amount: '7000.50' }])

function form(o: { mode?: string; accounts?: string; withFiles?: boolean; cut?: string } = {}) {
  const f = new FormData()
  if (o.withFiles !== false) { f.set('partyFile', file(partyBuf, 'p.xls')); f.set('stockFile', file(stockBuf, 's.xls')) }
  f.set('cutOver', o.cut ?? '2031-04-01')
  f.set('existingMode', o.mode ?? 'skip')
  f.set('accounts', o.accounts ?? '[]')
  return f
}
const idle = { status: 'idle' } as const
async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try { return await fn() } catch (e) { if (e instanceof Error && e.message === 'NEXT_REDIRECT') return undefined; throw e }
}

let bizId = '', otherId = ''
beforeAll(async () => {
  bizId = (await prisma.business.create({ data: { name: 'V2 Biz', stateCode: '33' } })).id
  otherId = (await prisma.business.create({ data: { name: 'V2 Other', stateCode: '33' } })).id
  ctx.businessId = bizId
  await prisma.party.create({ data: { businessId: bizId, name: 'party a', type: 'CUSTOMER' } })
  await prisma.item.create({ data: { businessId: bizId, name: 'Item A', unit: 'PCS', salePrice: '10' } })
  await prisma.party.create({ data: { businessId: otherId, name: 'Party B', type: 'SUPPLIER', openingBalance: '77' } })
})
afterAll(async () => { await prisma.business.deleteMany({ where: { id: { in: [bizId, otherId] } } }) })

describe('Vyapar opening-balance import', () => {
  it('previews without writing anything', async () => {
    const p = await act.previewVyaparAction({ status: 'idle' }, form())
    expect(p.status).toBe('preview')
    expect(p.parties).toHaveLength(4)
    expect(p.parties!.find((x) => x.name === 'Party A')!.existing).not.toBeNull()
    expect(p.partyTotals).toMatchObject({ receivable: '1500.00', payable: '2000.00' })
    expect(p.stockTotals).toMatchObject({ count: 4, negativeCount: 1, zeroCount: 1, value: null })
    expect(await prisma.party.count({ where: { businessId: bizId } })).toBe(1)
  })

  it('rejects a bad file by content and a missing file', async () => {
    const f = new FormData(); f.set('partyFile', new File([new Uint8Array([77, 90, 0, 1])], 'x.xls'))
    expect((await act.previewVyaparAction({ status: 'idle' }, f)).status).toBe('error')
    expect((await act.previewVyaparAction({ status: 'idle' }, new FormData())).status).toBe('error')
  })

  it('imports new rows, leaves existing ones, posts openings, and the books balance', async () => {
    const r = await act.importVyaparAction(idle, form({ accounts: ACCOUNTS }))
    expect(r.status).toBe('done')
    expect(r.parties).toEqual({ created: 3, updated: 0, skipped: 1 })
    expect(r.items).toEqual({ created: 3, updated: 0, skipped: 1 })
    expect(r.accounts).toEqual({ created: 2, updated: 0 })

    const x = await prisma.item.findFirstOrThrow({ where: { businessId: bizId, name: 'Item X' } })
    expect(x.stockQty.toString()).toBe('10')
    expect(x.stockValue.toString()).toBe('200')
    expect(x.avgCost?.toString()).toBe('20')
    const y = await prisma.item.findFirstOrThrow({ where: { businessId: bizId, name: 'Item Y' } })
    expect(y.stockQty.toString()).toBe('0')
    const move = await prisma.stockLedger.findFirstOrThrow({ where: { itemId: x.id } })
    expect(move.date.toISOString().slice(0, 10)).toBe('2031-04-01')

    expect((await totalReceivable(bizId)).toNumber()).toBe(500)
    expect((await totalPayable(bizId)).toNumber()).toBe(2000)
    const b = await prisma.party.findFirstOrThrow({ where: { businessId: bizId, name: 'Party B' } })
    expect(b.type).toBe('SUPPLIER')
    expect(Number(b.openingBalance)).toBe(2000)
    const sum = await accountBalances(bizId)
    expect(sum.cash.toNumber()).toBe(3000)
    expect(sum.bank.toNumber()).toBe(7000.5)
    expect(await prisma.journalEntry.count({ where: { businessId: bizId, sourceType: 'PARTY_OPEN' } })).toBe(2)
    expect(await prisma.journalEntry.count({ where: { businessId: bizId, sourceType: 'MONEY_OPEN' } })).toBe(2)
    expect(await prisma.journalEntry.count({ where: { businessId: bizId, sourceType: 'STOCK_MOVE' } })).toBe(1)
    expect(await verifyLedger(bizId)).toEqual([])
    for (const d of ['2031-03-01', '2031-04-01', '2031-04-02', '2032-01-01']) {
      expect((await balanceSheet(bizId, new Date(`${d}T00:00:00Z`))).difference.toNumber()).toBe(0)
    }
  })

  it('is idempotent: importing the same files again changes nothing', async () => {
    const before = await prisma.party.count({ where: { businessId: bizId } })
    const itemsBefore = await prisma.item.count({ where: { businessId: bizId } })
    const r = await act.importVyaparAction(idle, form())
    expect(r.parties).toEqual({ created: 0, updated: 0, skipped: 4 })
    expect(r.items).toEqual({ created: 0, updated: 0, skipped: 4 })
    expect(await prisma.party.count({ where: { businessId: bizId } })).toBe(before)
    expect(await prisma.item.count({ where: { businessId: bizId } })).toBe(itemsBefore)
    const clash = await act.importVyaparAction(idle, form({ accounts: JSON.stringify([{ name: 'V2 Bank', type: 'BANK', amount: '1' }]) }))
    expect(clash.status).toBe('error')
  })

  it('update mode sets existing opening balance and stock, once', async () => {
    const r = await act.importVyaparAction(idle, form({ mode: 'update' }))
    expect(r.parties).toEqual({ created: 0, updated: 1, skipped: 3 })
    expect(r.items).toEqual({ created: 0, updated: 1, skipped: 3 })
    expect((await totalReceivable(bizId)).toNumber()).toBe(1500)
    const a = await prisma.item.findFirstOrThrow({ where: { businessId: bizId, name: 'Item A' } })
    expect(a.stockQty.toString()).toBe('5')
    const again = await act.importVyaparAction(idle, form({ mode: 'update' }))
    expect(again.parties).toEqual({ created: 0, updated: 0, skipped: 4 })
    expect(again.items).toEqual({ created: 0, updated: 0, skipped: 4 })
    expect(await verifyLedger(bizId)).toEqual([])
    const bs = await balanceSheet(bizId, new Date('2031-04-02T00:00:00Z'))
    expect(bs.difference.toNumber()).toBe(0)
    expect(bs.capital.toNumber()).toBe(1500 + 200 + 10000.5 - 2000)
  })

  it('audits the import and the cut-over check matches the files', async () => {
    const logs = await prisma.auditLog.findMany({ where: { businessId: bizId, action: 'vyapar.import' } })
    expect(logs.length).toBeGreaterThanOrEqual(3)
    expect(logs.some((l) => parseCutoverSummary(l.summary)?.date === '2031-04-01')).toBe(true)
    const c = await cutoverCheck(bizId)
    expect(c.vyapar).toMatchObject({ receivable: '1500.00', payable: '2000.00', cashBank: '10000.50' })
    expect(c.app).toMatchObject({ receivable: '1500.00', payable: '2000.00', stockValue: '200.00' })
    expect(c.ledgerProblems).toBe(0)
    expect(c.balanced).toBe(true)
  })

  it('respects skip choices from the preview', async () => {
    const skipBiz = (await prisma.business.create({ data: { name: 'V2 Skip', stateCode: '33' } })).id
    const keep = ctx.businessId
    ctx.businessId = skipBiz
    try {
      const p = await act.previewVyaparAction({ status: 'idle' }, form())
      const rowD = p.parties!.find((x) => x.name === 'Party D')!.row
      const f = form(); f.set('skipParties', JSON.stringify([rowD])); f.set('skipZeroParties', '1'); f.set('skipZeroItems', '1')
      const r = await act.importVyaparAction(idle, f)
      expect(r.parties).toEqual({ created: 2, updated: 0, skipped: 2 })
      expect(r.items!.created).toBe(2) // Item A and Item X; the zero and negative ones are skipped
    } finally {
      ctx.businessId = keep
      await prisma.business.delete({ where: { id: skipBiz } })
    }
  })

  it('refuses staff, other businesses stay untouched, and a locked period blocks the import', async () => {
    ctx.role = 'STAFF'
    redirects.length = 0
    const before = await prisma.party.count({ where: { businessId: bizId } })
    expect(await run(() => act.importVyaparAction(idle, form({ mode: 'update', cut: '2032-01-01' })))).toBeUndefined()
    expect(await run(() => act.previewVyaparAction({ status: 'idle' }, form()))).toBeUndefined()
    expect(redirects).toEqual(['/dashboard?error=owner-only', '/dashboard?error=owner-only'])
    ctx.role = 'OWNER'
    expect(await prisma.party.count({ where: { businessId: bizId } })).toBe(before)

    const other = await prisma.party.findFirstOrThrow({ where: { businessId: otherId } })
    expect(Number(other.openingBalance)).toBe(77)
    expect(await prisma.party.count({ where: { businessId: otherId } })).toBe(1)

    ctx.lockedThrough = new Date('2031-04-01T00:00:00Z')
    const r = await act.importVyaparAction(idle, form({ mode: 'update' }))
    ctx.lockedThrough = null
    expect(r.status).toBe('error')
    expect(r.message).toMatch(/locked/i)
  })
})

const REAL_PARTY = 'ExcelSheet/All_Party_Report_01-04-2026.xls'
const REAL_STOCK = 'ExcelSheet/Stock_Detail_Report_01-04-2026_to_31-03-2027.xls'
describe.skipIf(!existsSync(REAL_PARTY) || !existsSync(REAL_STOCK))('real Vyapar exports (only when present)', () => {
  it('parse cleanly and the stock total matches the file total row', () => {
    const p = parseVyaparParties(readFileSync(REAL_PARTY))
    const s = parseVyaparStock(readFileSync(REAL_STOCK))
    expect(p.parties.length).toBeGreaterThan(0)
    expect(p.skipped).toEqual([])
    expect(s.skipped).toEqual([])
    expect(s.warnings).toEqual([])
    expect(s.declared?.qty).toBe(Number(s.totals.qty).toString())
  })
})
