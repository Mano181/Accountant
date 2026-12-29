import 'dotenv/config'
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'

vi.mock('next/cache', () => ({ revalidatePath: () => {}, revalidateTag: () => {} }))
const redirects: string[] = []
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { redirects.push(url); throw new Error('NEXT_REDIRECT') },
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
}))
const tenant: { id: string; role?: string } = { id: '' }
vi.mock('@/lib/tenant', () => ({
  requireBusiness: async () => ({ userId: 'u', role: tenant.role, business: { id: tenant.id, name: 'Units', stateCode: '33', gstin: null, lockedThrough: null } }),
}))

const { prisma } = await import('@/lib/db')
const inv = await import('@/app/(app)/invoices/actions')
const pur = await import('@/app/(app)/purchases/actions')
const cn = await import('@/app/(app)/credit-notes/actions')
const dn = await import('@/app/(app)/debit-notes/actions')
const so = await import('@/app/(app)/sale-orders/actions')
const items = await import('@/app/(app)/items/actions')
const pos = await import('@/app/(pos)/pos/actions')
const { salesMargins } = await import('@/lib/margins')
const { verifyLedger } = await import('@/lib/ledger')
const { idleState } = await import('@/lib/action-result')

async function run<T>(fn: () => Promise<T>) {
  try { return await fn() } catch (e) { if (e instanceof Error && e.message === 'NEXT_REDIRECT') return undefined; throw e }
}
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f }

let wa = '', fifo = '', n = 0
let customer = '', supplier = ''
const line = (itemId: string, qty: number, unit: string, rate: number) => JSON.stringify([{ itemId, description: 'Screw', qty, unit, rate, discountPct: 0, gstRatePct: 0 }])
const doc = (partyId: string, lines: string, extra: Record<string, string> = {}) =>
  form({ partyId, date: '2026-06-10', placeOfSupplyState: '33', isGst: 'false', lines, ...extra })

const buy = (itemId: string, qty: number, unit: string, rate: number) => run(() => pur.createPurchaseAction(idleState, doc(supplier, line(itemId, qty, unit, rate), { billNo: `B${++n}` })))
const sell = (itemId: string, qty: number, unit: string, rate: number, extra = {}) => run(() => inv.createInvoiceAction(idleState, doc(customer, line(itemId, qty, unit, rate), extra)))
const item = (id: string) => prisma.item.findUniqueOrThrow({ where: { id } })
const stock = async (id: string) => { const i = await item(id); return [Number(i.stockQty), Number(i.stockValue)] }
const makeItem = async (data: object = {}) => (await prisma.item.create({ data: { businessId: tenant.id, name: `Screw ${++n}`, unit: 'PCS', packUnit: 'BOX', packSize: 100, salePrice: 2, gstRatePct: 0, ...data } })).id
const units = (id: string, o: Record<string, string>) => run(() => items.setItemUnitsAction(id, idleState, form(o)))
const lastInvoice = () => prisma.invoice.findFirstOrThrow({ where: { businessId: tenant.id }, orderBy: { createdAt: 'desc' }, include: { lines: true } })
const clean = async () => expect(await verifyLedger(tenant.id)).toEqual([])

async function use(id: string) {
  tenant.id = id
  customer = (await prisma.party.findFirstOrThrow({ where: { businessId: id, type: 'CUSTOMER' } })).id
  supplier = (await prisma.party.findFirstOrThrow({ where: { businessId: id, type: 'SUPPLIER' } })).id
}
beforeAll(async () => {
  const make = async (stockValuation: 'WEIGHTED_AVERAGE' | 'FIFO') => (await prisma.business.create({
    data: { name: `Units ${stockValuation}`, stateCode: '33', invoicePrefix: 'U-', nonGstPrefix: 'UB-', stockValuation, parties: { create: [{ name: 'C', type: 'CUSTOMER', stateCode: '33' }, { name: 'S', type: 'SUPPLIER', stateCode: '33' }] } },
  })).id
  wa = await make('WEIGHTED_AVERAGE'); fifo = await make('FIFO')
})
afterAll(async () => { await prisma.business.deleteMany({ where: { id: { in: [wa, fifo] } } }) })
beforeEach(async () => { tenant.role = undefined; await use(wa) })

describe('buying and selling in either unit', () => {
  it('counts stock in the loose unit, whichever unit the bill uses', async () => {
    const id = await makeItem()
    await buy(id, 2, 'BOX', 110)
    expect(await stock(id)).toEqual([200, 220])
    expect(Number((await item(id)).purchasePrice)).toBe(1.1)
    await sell(id, 1, 'BOX', 150)
    await sell(id, 30, 'PCS', 2)
    expect(await stock(id)).toEqual([70, 77])
    expect(Number((await lastInvoice()).lines[0].unitFactor)).toBe(1)
    await clean()
  })
  it('editing a bill from loose to box, then cancelling it, puts stock right', async () => {
    const id = await makeItem()
    await buy(id, 3, 'BOX', 100)
    await sell(id, 10, 'PCS', 2)
    const i = await lastInvoice()
    await run(() => inv.updateInvoiceAction(i.id, idleState, doc(customer, line(id, 2, 'BOX', 150))))
    expect((await stock(id))[0]).toBe(100)
    await run(() => inv.deleteInvoiceAction(form({ invoiceId: i.id })))
    expect(await stock(id)).toEqual([300, 300])
    await clean()
  })
  it('returns from a customer and to a supplier work by the box', async () => {
    const id = await makeItem()
    await buy(id, 3, 'BOX', 100)
    await sell(id, 1, 'BOX', 150)
    await run(() => cn.createCreditNoteAction(idleState, doc(customer, line(id, 1, 'BOX', 150))))
    expect(await stock(id)).toEqual([300, 300])
    await run(() => dn.createDebitNoteAction(idleState, doc(supplier, line(id, 1, 'BOX', 100))))
    expect(await stock(id)).toEqual([200, 200])
    await clean()
  })
  it('POS sells by the box', async () => {
    const id = await makeItem()
    await buy(id, 2, 'BOX', 100)
    const r = await pos.completePOSSaleAction({ placeOfSupplyState: '33', isGst: false, lines: [{ itemId: id, description: 'S', qty: 1, unit: 'BOX', rate: 150 }], tenders: [{ mode: 'CASH', amount: 150 }] })
    expect(r.ok).toBe(true)
    expect((await stock(id))[0]).toBe(100)
  })
  it('an order for a box is filled by loose sales', async () => {
    const id = await makeItem()
    await buy(id, 2, 'BOX', 100)
    await run(() => so.createSaleOrderAction(idleState, doc(customer, line(id, 1, 'BOX', 150))))
    const order = await prisma.saleOrder.findFirstOrThrow({ where: { businessId: wa }, orderBy: { createdAt: 'desc' } })
    await sell(id, 50, 'PCS', 2, { saleOrderId: order.id })
    const half = await prisma.saleOrder.findUniqueOrThrow({ where: { id: order.id }, include: { lines: true } })
    expect([half.status, Number(half.lines[0].fulfilledQty)]).toEqual(['PARTIAL', 0.5])
    await sell(id, 50, 'PCS', 2, { saleOrderId: order.id })
    expect((await prisma.saleOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('CLOSED')
  })
  it('the profit report adds boxes and loose together', async () => {
    const id = await makeItem()
    await buy(id, 2, 'BOX', 100)
    await sell(id, 1, 'BOX', 150)
    await sell(id, 10, 'PCS', 2)
    const row = (await salesMargins(wa, new Date('2026-06-01'), new Date('2026-07-01'), 'item')).find((r) => r.key === id)!
    expect([row.qty.toNumber(), row.revenue.toNumber(), row.cost.toNumber()]).toEqual([110, 170, 110])
  })
})

describe('setting up two units', () => {
  it.each(['wa', 'fifo'])('converts an item counted in boxes to loose, at the same value (%s)', async (which) => {
    await use(which === 'wa' ? wa : fifo)
    const id = await makeItem({ unit: 'BOX', packUnit: null, packSize: null, salePrice: 150, lowStockAt: 2, wholesalePrice: 140 })
    await buy(id, 5, 'BOX', 100)
    await buy(id, 5, 'BOX', 120)
    await sell(id, 2, 'BOX', 150)
    const [, value] = await stock(id)
    const old = await lastInvoice()
    await units(id, { unit: 'PCS', packUnit: 'BOX', packSize: '100', packPrice: '150', salePrice: '2' })
    const after = await item(id)
    expect([after.unit, after.packUnit, Number(after.stockQty), Number(after.stockValue)]).toEqual(['PCS', 'BOX', 800, value])
    expect([Number(after.salePrice), Number(after.packPrice), Number(after.lowStockAt), Number(after.wholesalePrice)]).toEqual([2, 150, 200, 1.4])
    await sell(id, 50, 'PCS', 2)
    expect((await stock(id))[0]).toBe(750)
    // A bill from before the change still undoes exactly what it did
    await run(() => inv.deleteInvoiceAction(form({ invoiceId: old.id })))
    expect((await stock(id))[0]).toBe(950)
    await clean()
  })
  it('adding a bigger unit leaves the count alone; the size can be corrected without touching old bills', async () => {
    const id = await makeItem({ packUnit: null, packSize: null })
    await buy(id, 200, 'PCS', 1)
    await units(id, { unit: 'PCS', packUnit: 'BOX', packSize: '50', packPrice: '' })
    await sell(id, 1, 'BOX', 90)
    expect((await stock(id))[0]).toBe(150)
    const i = await lastInvoice()
    await units(id, { unit: 'PCS', packUnit: 'BOX', packSize: '60', packPrice: '' })
    await run(() => inv.deleteInvoiceAction(form({ invoiceId: i.id })))
    expect((await stock(id))[0]).toBe(200)
  })
  it('refuses unclear or impossible set-ups, and staff', async () => {
    const id = await makeItem({ unit: 'NOS', packUnit: null, packSize: null })
    expect(await units(id, { unit: 'PCS', packUnit: 'BOX', packSize: '10' })).toMatchObject({ status: 'error' })
    expect(await units(id, { unit: 'NOS', packUnit: 'BOX', packSize: '1' })).toMatchObject({ status: 'error' })
    expect(await units(id, { unit: 'NOS', packUnit: 'NOS', packSize: '10' })).toMatchObject({ status: 'error' })
    tenant.role = 'STAFF'
    await units(id, { unit: 'NOS', packUnit: 'BOX', packSize: '10' })
    expect(redirects.at(-1)).toContain('owner-only')
    expect((await item(id)).packUnit).toBeNull()
  })
  it('an item created without a bigger unit has none, from the form or inside a bill', async () => {
    await run(() => items.createItemAction(idleState, form({ name: 'Plain form', unit: 'PCS', salePrice: '1', hsnCode: '', barcode: '', category: '', gstRatePct: '0', lowStockAt: '' })))
    await items.quickCreateItemAction({ name: 'Plain quick' })
    const made = await prisma.item.findMany({ where: { businessId: wa, name: { startsWith: 'Plain' } } })
    expect(made.map((i) => i.packUnit)).toEqual([null, null])
  })
  it('staff can add and edit an item, though their form has no cost field', async () => {
    tenant.role = 'STAFF'
    const f = { name: 'Staff item', unit: 'PCS', salePrice: '5', hsnCode: '', barcode: '', category: '', gstRatePct: '0', lowStockAt: '', wholesalePrice: '' }
    await run(() => items.createItemAction(idleState, form({ ...f, openingStock: '0' })))
    const made = await prisma.item.findFirstOrThrow({ where: { businessId: wa, name: 'Staff item' } })
    await prisma.item.update({ where: { id: made.id }, data: { purchasePrice: 3 } })
    await run(() => items.updateItemAction(made.id, idleState, form({ ...f, salePrice: '6' })))
    const after = await item(made.id)
    expect([Number(after.salePrice), Number(after.purchasePrice)]).toEqual([6, 3])
  })
  it('editing the item keeps its loose unit while it has two', async () => {
    const id = await makeItem()
    await run(() => items.updateItemAction(id, idleState, form({ name: 'Renamed', unit: 'KGS', salePrice: '2', gstRatePct: '0', hsnCode: '', barcode: '', category: '', purchasePrice: '', wholesalePrice: '', lowStockAt: '' })))
    expect(await item(id)).toMatchObject({ name: 'Renamed', unit: 'PCS', packUnit: 'BOX' })
  })
})
