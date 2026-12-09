import 'dotenv/config'
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

vi.mock('next/cache', () => ({ revalidatePath: () => {}, revalidateTag: () => {} }))
vi.mock('next/navigation', () => ({
  redirect: () => { throw new Error('NEXT_REDIRECT') },
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
}))

const ctx = { businessId: '' }
vi.mock('@/lib/tenant', () => ({
  requireBusiness: async () => ({
    userId: 'test-user', role: 'OWNER',
    business: { id: ctx.businessId, name: 'FIFO Biz', stateCode: '33', invoicePrefix: 'FF-', nonGstPrefix: 'FFN-', lockedThrough: null },
  }),
}))

const { prisma } = await import('@/lib/db')
const inv = await import('@/app/(app)/invoices/actions')
const pur = await import('@/app/(app)/purchases/actions')
const cn = await import('@/app/(app)/credit-notes/actions')
const dn = await import('@/app/(app)/debit-notes/actions')
const settings = await import('@/app/(app)/settings/business/actions')
const { moveStock, reverseStock, replayFifo } = await import('@/lib/stock')
const { balanceSheet } = await import('@/lib/reports')
const { verifyLedger, rebuildLedger } = await import('@/lib/ledger')
const { trialBalance } = await import('@/lib/ledger-reports')

const idle = { status: 'idle' } as const
async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try { return await fn() } catch (e) { if (e instanceof Error && e.message === 'NEXT_REDIRECT') return undefined; throw e }
}
const num = (d: { toString(): string } | null | undefined) => Number(d?.toString() ?? 0)

let bizId = '', custId = '', suppId = ''
let seqNo = 0
const newItem = async (purchasePrice = 0) =>
  (await prisma.item.create({ data: { businessId: bizId, name: `FI-${++seqNo}`, unit: 'PCS', salePrice: '500', purchasePrice: String(purchasePrice), gstRatePct: '0' } })).id
const item = (id: string) => prisma.item.findUniqueOrThrow({ where: { id } })

function buy(itemId: string, qty: number, rate: number, date = '2030-01-10') {
  const f = new FormData()
  f.set('partyId', suppId); f.set('billNo', `B${++seqNo}`); f.set('date', date)
  f.set('lines', JSON.stringify([{ itemId, description: 'W', qty, unit: 'PCS', rate, gstRatePct: 0 }]))
  return run(() => pur.createPurchaseAction(idle, f))
}
function sell(itemId: string, qty: number, date = '2030-01-12') {
  const f = new FormData()
  f.set('partyId', custId); f.set('date', date); f.set('placeOfSupplyState', '33'); f.set('isGst', 'false')
  f.set('lines', JSON.stringify([{ itemId, description: 'W', hsnCode: '8414', qty, unit: 'PCS', rate: 500, discountPct: 0, gstRatePct: 0 }]))
  return run(() => inv.createInvoiceAction(idle, f))
}
const noteForm = (partyId: string, itemId: string, qty: number, rate: number) => {
  const f = new FormData()
  f.set('partyId', partyId); f.set('date', '2030-01-14'); f.set('placeOfSupplyState', '33'); f.set('isGst', 'false')
  f.set('lines', JSON.stringify([{ itemId, description: 'W', qty, unit: 'PCS', rate, gstRatePct: 0 }]))
  return f
}
const latest = <T>(model: 'invoice' | 'purchase') =>
  (prisma[model] as unknown as { findFirstOrThrow: (a: unknown) => Promise<T> }).findFirstOrThrow({ where: { businessId: bizId }, orderBy: { createdAt: 'desc' } })

/** Value of everything the item's rows say, and the layers a fresh replay of them gives. */
async function state(itemId: string) {
  const rows = await prisma.stockLedger.findMany({ where: { itemId }, orderBy: { seq: 'asc' } })
  const st = replayFifo(rows)
  const layerValue = st.layers.reduce((t, l) => t + l.qty.toNumber() * l.cost.toNumber(), 0)
  const layerQty = st.layers.reduce((t, l) => t + l.qty.toNumber(), 0)
  return { st, layerValue, layerQty, deficit: st.deficits.reduce((t, d) => t + d.qty.toNumber(), 0), it: await item(itemId) }
}
async function cachesMatchLedger(itemId: string) {
  const it = await item(itemId)
  const agg = await prisma.stockLedger.aggregate({ where: { itemId }, _sum: { qtyDelta: true, valueDelta: true } })
  expect(num(it.stockQty)).toBeCloseTo(num(agg._sum.qtyDelta), 3)
  expect(num(it.stockValue)).toBeCloseTo(num(agg._sum.valueDelta), 3)
}
async function cleanBooks(label: string) {
  expect(await verifyLedger(bizId), label).toEqual([])
  for (const d of ['2030-01-11', '2030-01-13', '2030-02-01']) {
    const bs = await balanceSheet(bizId, new Date(`${d}T00:00:00Z`))
    expect(bs.difference.toNumber(), `${label} at ${d}`).toBeCloseTo(0, 1)
  }
}

beforeAll(async () => {
  bizId = (await prisma.business.create({ data: { name: 'FIFO Biz', stateCode: '33', invoicePrefix: 'FF-', nonGstPrefix: 'FFN-', stockValuation: 'FIFO' } })).id
  ctx.businessId = bizId
  custId = (await prisma.party.create({ data: { businessId: bizId, name: 'Cust', type: 'CUSTOMER', stateCode: '33' } })).id
  suppId = (await prisma.party.create({ data: { businessId: bizId, name: 'Supp', type: 'SUPPLIER', stateCode: '33' } })).id
})
afterAll(async () => {
  await prisma.business.deleteMany({ where: { id: { in: [bizId, ...extraBiz] } } })
})
const extraBiz: string[] = []

describe('FIFO valuation', () => {
  it('sales consume the oldest layers first, across layers and partially', async () => {
    const id = await newItem()
    await buy(id, 10, 100)
    await buy(id, 10, 200)
    await sell(id, 15)
    let s = await state(id)
    expect(num(s.it.stockQty)).toBe(5)
    expect(num(s.it.stockValue)).toBe(1000) // 5 left, all from the 200 layer
    expect(num(s.it.avgCost)).toBe(200)
    const row = await prisma.stockLedger.findFirstOrThrow({ where: { itemId: id, reason: 'SALE' } })
    expect(num(row.valueDelta)).toBe(-(10 * 100 + 5 * 200))
    await sell(id, 3)
    s = await state(id)
    expect(num(s.it.stockValue)).toBe(400)
    expect(s.layerValue).toBeCloseTo(400, 3)
    expect(s.layerQty).toBe(2)
    await cachesMatchLedger(id)
  })

  it('negative stock: the next purchase fills the deficit and the sale ends up costed at the purchase cost', async () => {
    const id = await newItem(80) // reference price: the provisional cost
    await sell(id, 5)
    let s = await state(id)
    expect(num(s.it.stockQty)).toBe(-5)
    expect(num(s.it.stockValue)).toBe(-400) // provisional, at the reference price
    expect(s.deficit).toBe(5)

    await buy(id, 10, 100) // 1000 for 10: the 5 sold units really cost 100 each
    s = await state(id)
    expect(num(s.it.stockQty)).toBe(5)
    expect(num(s.it.stockValue)).toBe(500) // 5 units at 100, as FIFO says
    expect(s.layerValue).toBeCloseTo(500, 3)
    expect(s.deficit).toBe(0)
    const sale = await prisma.stockLedger.findFirstOrThrow({ where: { itemId: id, reason: 'SALE' } })
    const fill = await prisma.stockLedger.findFirstOrThrow({ where: { itemId: id, refType: 'FIFO_DEFICIT_FILL' } })
    expect(num(fill.qtyDelta)).toBe(0)
    expect(num(sale.valueDelta) + num(fill.valueDelta)).toBe(-500) // the sale's total cost is 5 x 100
    expect(num(s.it.avgCost)).toBe(100)

    // The fill is cost of goods in the ledger, not "stock gains and losses"
    const entry = await prisma.journalEntry.findFirstOrThrow({ where: { businessId: bizId, sourceType: 'STOCK_MOVE', sourceId: fill.id }, include: { lines: { include: { account: true } } } })
    const cogs = entry.lines.find((l) => l.account.key === 'COGS')!
    expect(num(cogs.debit)).toBe(100)
    expect(entry.lines.some((l) => l.account.key === 'STOCK_CORRECTION')).toBe(false)
    await cachesMatchLedger(id)
    await cleanBooks('deficit fill')
  })

  it('a deficit filled by a cheaper purchase reduces cost of goods', async () => {
    const id = await newItem(150)
    await sell(id, 4)
    await buy(id, 4, 100)
    const s = await state(id)
    expect(num(s.it.stockQty)).toBe(0)
    expect(num(s.it.stockValue)).toBe(0)
    const rows = await prisma.stockLedger.findMany({ where: { itemId: id, reason: { in: ['SALE', 'ADJUSTMENT'] } } })
    expect(rows.reduce((t, r) => t + num(r.valueDelta), 0)).toBe(-400) // 4 x 100
    await cleanBooks('cheaper fill')
  })

  it('a purchase partly filling a deficit leaves the rest as a layer', async () => {
    const id = await newItem(50)
    await sell(id, 3)
    await buy(id, 2, 70) // fills 2 of the 3 missing units
    let s = await state(id)
    expect(s.deficit).toBe(1)
    expect(s.layerQty).toBe(0)
    await buy(id, 6, 90) // fills 1, 5 left at 90
    s = await state(id)
    expect(s.deficit).toBe(0)
    expect(num(s.it.stockQty)).toBe(5)
    expect(num(s.it.stockValue)).toBe(450)
    const sold = await prisma.stockLedger.findMany({ where: { itemId: id, OR: [{ reason: 'SALE' }, { refType: 'FIFO_DEFICIT_FILL' }] } })
    expect(sold.reduce((t, r) => t + num(r.valueDelta), 0)).toBe(-(2 * 70 + 1 * 90))
    await cleanBooks('partial fill')
  })

  it('sales returns, purchase returns and cancelling a sale keep layers equal to a replay of the ledger', async () => {
    const id = await newItem()
    await buy(id, 10, 100)
    await buy(id, 10, 200)
    await sell(id, 12) // 10 x 100 + 2 x 200 = 1400
    const sale = await latest<{ id: string }>('invoice')

    // A purchase return takes the oldest layer left (the 200s here)
    const debit = noteForm(suppId, id, 3, 200)
    await run(() => dn.createDebitNoteAction(idle, debit))
    let s = await state(id)
    expect(num(s.it.stockQty)).toBe(5)
    expect(num(s.it.stockValue)).toBe(1000) // 8 left at 200, 3 returned
    expect(s.layerValue).toBeCloseTo(num(s.it.stockValue), 3)

    // A sales return adds a layer
    await run(() => cn.createCreditNoteAction(idle, noteForm(custId, id, 1, 500)))
    s = await state(id)
    expect(num(s.it.stockQty)).toBe(6)
    expect(s.layerQty).toBe(6)
    expect(s.layerValue).toBeCloseTo(num(s.it.stockValue), 3)

    // Cancelling the sale puts its 12 units back at exactly the 1400 they were taken out at
    const before = num(s.it.stockValue)
    const f = new FormData(); f.set('invoiceId', sale.id)
    await run(() => inv.deleteInvoiceAction(f))
    s = await state(id)
    expect(num(s.it.stockQty)).toBe(18)
    expect(num(s.it.stockValue)).toBe(before + 1400)
    expect(s.layerValue).toBeCloseTo(num(s.it.stockValue), 3)
    await cachesMatchLedger(id)
    await cleanBooks('returns and cancel')
  })

  it('cancelling an unsold purchase removes its own layer, not the oldest', async () => {
    const id = await newItem()
    await buy(id, 5, 100)
    await buy(id, 5, 300)
    const p = await latest<{ id: string }>('purchase')
    const f = new FormData(); f.set('purchaseId', p.id)
    await run(() => pur.deletePurchaseAction(f))
    let s = await state(id)
    expect(num(s.it.stockQty)).toBe(5)
    expect(num(s.it.stockValue)).toBe(500)
    expect(s.layerValue).toBeCloseTo(500, 3)
    await sell(id, 5)
    s = await state(id)
    expect(num(s.it.stockValue)).toBe(0)
    await cleanBooks('purchase cancel')
  })

  it('editing a sale re-costs it from the layers', async () => {
    const id = await newItem()
    await buy(id, 10, 100)
    await buy(id, 10, 200)
    await sell(id, 4)
    const sale = await latest<{ id: string }>('invoice')
    const f = new FormData()
    f.set('partyId', custId); f.set('date', '2030-01-12'); f.set('placeOfSupplyState', '33'); f.set('isGst', 'false')
    f.set('lines', JSON.stringify([{ itemId: id, description: 'W', hsnCode: '8414', qty: 12, unit: 'PCS', rate: 500, discountPct: 0, gstRatePct: 0 }]))
    await run(() => inv.updateInvoiceAction(sale.id, idle, f))
    const s = await state(id)
    expect(num(s.it.stockQty)).toBe(8)
    expect(num(s.it.stockValue)).toBe(1600) // 8 left from the 200 layer
    expect(s.layerValue).toBeCloseTo(1600, 3)
    await cachesMatchLedger(id)
    await cleanBooks('edit')
  })

  it('concurrent sales each take their own layers', async () => {
    const id = await newItem()
    await buy(id, 5, 10)
    await buy(id, 5, 20)
    const when = new Date('2030-01-12T00:00:00Z')
    await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        prisma.$transaction((tx) => moveStock(tx, { businessId: bizId, itemId: id, qtyDelta: -1, date: when, reason: 'ADJUSTMENT', refType: 'CONC', refId: `c${i}` })),
      ),
    )
    const s = await state(id)
    expect(num(s.it.stockQty)).toBe(4)
    expect(num(s.it.stockValue)).toBe(80) // 5 x 10 and 1 x 20 gone
    const total = (await prisma.stockLedger.aggregate({ where: { itemId: id, refType: 'CONC' }, _sum: { valueDelta: true } }))._sum.valueDelta
    expect(num(total)).toBe(-70)
    await cachesMatchLedger(id)
  })

  it('a rebuilt ledger reproduces the same entries', async () => {
    await rebuildLedger(bizId)
    expect(await verifyLedger(bizId)).toEqual([])
    const tb = await trialBalance(bizId, new Date('2031-01-01T00:00:00Z'))
    expect(tb.debit.toNumber()).toBeCloseTo(tb.credit.toNumber(), 2)
  })

  it('reverseStock negates exactly what was posted and layers follow the ledger', async () => {
    const id = await newItem()
    await prisma.$transaction(async (tx) => {
      await moveStock(tx, { businessId: bizId, itemId: id, qtyDelta: 4, value: 400, date: new Date('2030-01-01'), reason: 'OPENING', refType: 'OPENING' })
      await moveStock(tx, { businessId: bizId, itemId: id, qtyDelta: -3, date: new Date('2030-01-02'), reason: 'ADJUSTMENT', refType: 'ADJ', refId: 'adj1' })
      await reverseStock(tx, { businessId: bizId, refId: 'adj1', refTypes: ['ADJ'], reversalRefType: 'ADJ_CANCELLED', date: new Date('2030-01-03') })
    })
    const s = await state(id)
    expect(num(s.it.stockQty)).toBe(4)
    expect(num(s.it.stockValue)).toBe(400)
    expect(s.layerValue).toBeCloseTo(400, 3)
  })
})

describe('valuation setting', () => {
  it('can be chosen only before any stock moves, and the change is audited', async () => {
    const b = await prisma.business.create({ data: { name: 'FIFO Setting', stateCode: '33' } })
    extraBiz.push(b.id)
    const prev = ctx.businessId
    ctx.businessId = b.id
    const form = (v: string) => { const f = new FormData(); f.set('stockValuation', v); return f }
    await run(() => settings.setStockValuationAction(form('FIFO')))
    expect((await prisma.business.findUniqueOrThrow({ where: { id: b.id } })).stockValuation).toBe('FIFO')
    expect(await prisma.auditLog.count({ where: { businessId: b.id, action: 'settings.stock-valuation' } })).toBe(1)

    const it = await prisma.item.create({ data: { businessId: b.id, name: 'X', unit: 'PCS', salePrice: '1', gstRatePct: '0' } })
    await prisma.$transaction((tx) => moveStock(tx, { businessId: b.id, itemId: it.id, qtyDelta: 1, value: 5, date: new Date('2030-01-01'), reason: 'OPENING', refType: 'OPENING' }))
    await run(() => settings.setStockValuationAction(form('WEIGHTED_AVERAGE')))
    expect((await prisma.business.findUniqueOrThrow({ where: { id: b.id } })).stockValuation).toBe('FIFO')
    ctx.businessId = prev
  })

  it('weighted-average businesses are valued as before', async () => {
    const b = await prisma.business.create({ data: { name: 'WA Biz', stateCode: '33' } })
    extraBiz.push(b.id)
    const it = await prisma.item.create({ data: { businessId: b.id, name: 'X', unit: 'PCS', salePrice: '1', gstRatePct: '0' } })
    await prisma.$transaction(async (tx) => {
      await moveStock(tx, { businessId: b.id, itemId: it.id, qtyDelta: 10, value: 1000, date: new Date('2030-01-01'), reason: 'OPENING', refType: 'OPENING' })
      await moveStock(tx, { businessId: b.id, itemId: it.id, qtyDelta: 10, value: 2000, date: new Date('2030-01-02'), reason: 'PURCHASE', refType: 'X' })
      await moveStock(tx, { businessId: b.id, itemId: it.id, qtyDelta: -10, date: new Date('2030-01-03'), reason: 'ADJUSTMENT', refType: 'Y' })
    })
    const after = await prisma.item.findUniqueOrThrow({ where: { id: it.id } })
    expect(num(after.stockValue)).toBe(1500) // 10 sold at the 150 average
  })
})
