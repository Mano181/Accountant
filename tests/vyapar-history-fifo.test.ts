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

  it('never revalues an item that is below zero, and the check reports its provisional cost instead', async () => {
    const { moveStock } = await import('@/lib/stock')
    const { reconcileHistory } = await import('@/lib/vyapar-history-check')
    const b = await prisma.business.create({ data: { name: 'VF Below', stateCode: '34', stockValuation: 'FIFO' } })
    ids.push(b.id)
    const model = await readVyaparHistory(vyb)
    const r = await importHistory(prisma, b.id, model)
    await importHistoryMoney(prisma, b.id, model, r.maps, { matchVyaparStockValue: false })
    // Sell 3 more of an item that ends at zero, so it goes below zero with a provisional (negative) value
    const z = await prisma.item.findFirstOrThrow({ where: { businessId: b.id, name: 'Item Z' } })
    await prisma.$transaction((tx) => moveStock(tx, { businessId: b.id, itemId: z.id, qtyDelta: -3, date: new Date('2026-06-30T00:00:00Z'), reason: 'ADJUSTMENT', refType: 'TEST', refId: 'below-zero' }))
    const before = await prisma.item.findUniqueOrThrow({ where: { id: z.id } })
    expect(num(before.stockQty)).toBe(-3)

    // The revaluation step (re-run, restartable) must leave that item alone
    await importHistoryMoney(prisma, b.id, model, r.maps, { matchVyaparStockValue: true })
    const after = await prisma.item.findUniqueOrThrow({ where: { id: z.id } })
    expect(after.stockValue.toString()).toBe(before.stockValue.toString())
    expect(await prisma.stockLedger.count({ where: { itemId: z.id, refType: 'STOCK_REVALUATION' } })).toBe(0)
    expect(await verifyLedger(b.id)).toEqual([])

    // Reported as INFO, not counted against the closing stock value of items in stock
    const report = await reconcileHistory(prisma, b.id, model, { spreadAdvances: true })
    const info = report.rows.find((row) => row.key === 'stock.value.belowZero')
    if (num(before.stockValue) !== 0) expect(info?.status).toBe('INFO')
    expect(report.rows.find((row) => row.key === 'stock.value.total')?.status).toBe('OK')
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
