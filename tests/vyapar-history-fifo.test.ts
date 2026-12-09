import 'dotenv/config'
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { makeHistoryVyb, HISTORY_EXPECTED } from './vyb-history-fixture'

vi.mock('next/cache', () => ({ revalidatePath: () => {}, revalidateTag: () => {} }))

const { prisma } = await import('@/lib/db')
const { importHistory } = await import('@/lib/vyapar-history')
const { importHistoryMoney } = await import('@/lib/vyapar-history-money')
const { runHistoryStep } = await import('@/lib/vyapar-history-run')
const { readVyaparHistory } = await import('@/lib/vyapar-history-read')
const { verifyLedger } = await import('@/lib/ledger')
const { balanceSheet } = await import('@/lib/reports')

const num = (v: { toString(): string } | null | undefined) => (v == null ? 0 : Number(v.toString()))
const ids: string[] = []
let vyb: Uint8Array
beforeAll(async () => { vyb = await makeHistoryVyb() })
afterAll(async () => { await prisma.business.deleteMany({ where: { id: { in: ids } } }) })

describe('Vyapar history import under FIFO', () => {
  it('reproduces Vyapar\'s stock values before any revaluation, including an item sold before it was bought', async () => {
    const b = await prisma.business.create({ data: { name: 'VF Biz', stateCode: '34', stockValuation: 'FIFO' } })
    ids.push(b.id)
    const model = await readVyaparHistory(vyb)
    const r = await importHistory(prisma, b.id, model)
    const money = await importHistoryMoney(prisma, b.id, model, r.maps, { matchVyaparStockValue: false })
    expect(money.created.revaluations).toBeUndefined()
    const items = new Map((await prisma.item.findMany({ where: { businessId: b.id } })).map((i) => [i.name, i]))
    // X and Y were partly sold before their purchases (negative stock); Z is bought and sold on one day
    expect(num(items.get('Item X')!.stockValue)).toBe(450)
    expect(num(items.get('Item Y')!.stockValue)).toBe(50)
    expect(num(items.get('Item Z')!.stockValue)).toBe(0)
    for (const [name, it] of items) expect(it.stockQty.toString(), name).toBe(HISTORY_EXPECTED.stock[name])
    // The one item whose unpriced adjustments Vyapar values differently is left for the revaluation
    expect(num(items.get('Item W')!.stockValue)).toBe(130)
    expect(await verifyLedger(b.id)).toEqual([])
    const bs = await balanceSheet(b.id, new Date('2027-03-31T00:00:00Z'))
    expect(bs.difference.toNumber()).toBeCloseTo(0, 1)
  })

  it('a full run sets FIFO itself and the revaluation is only the small residual', async () => {
    const b = await prisma.business.create({ data: { name: 'VF Run', stateCode: '34' } })
    ids.push(b.id)
    const model = await readVyaparHistory(vyb)
    let state = await runHistoryStep(prisma, b.id, model)
    for (let i = 0; i < 50 && state.state === 'running'; i++) state = await runHistoryStep(prisma, b.id, model)
    expect(state.state).toBe('imported')
    expect((await prisma.business.findUniqueOrThrow({ where: { id: b.id } })).stockValuation).toBe('FIFO')
    const reval = await prisma.stockLedger.findMany({ where: { businessId: b.id, refType: 'STOCK_REVALUATION' } })
    expect(reval.map((r) => num(r.valueDelta))).toEqual([-10])
    const items = await prisma.item.findMany({ where: { businessId: b.id } })
    expect(items.reduce((t, i) => t + num(i.stockValue), 0).toFixed(2)).toBe(HISTORY_EXPECTED.stockValue)
    expect(await verifyLedger(b.id)).toEqual([])
  })
})
