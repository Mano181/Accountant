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
    business: { id: ctx.businessId, name: 'SV Biz', stateCode: '33', invoicePrefix: 'SV-', nonGstPrefix: 'SVN-', lockedThrough: null },
  }),
}))

const { prisma } = await import('@/lib/db')
const inv = await import('@/app/(app)/invoices/actions')
const pur = await import('@/app/(app)/purchases/actions')
const cn = await import('@/app/(app)/credit-notes/actions')
const dn = await import('@/app/(app)/debit-notes/actions')
const items = await import('@/app/(app)/items/actions')

const idle = { status: 'idle' } as const
async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try { return await fn() } catch (e) { if (e instanceof Error && e.message === 'NEXT_REDIRECT') return undefined; throw e }
}

let bizId = '', custId = '', suppId = '', itemId = ''
const item = () => prisma.item.findUniqueOrThrow({ where: { id: itemId } })
const num = (d: { toString(): string } | null) => Number(d?.toString() ?? 0)

function line(qty: number, rate: number, gst = 0) {
  return { itemId, description: 'Widget', hsnCode: '8414', qty, unit: 'PCS', rate, discountPct: 0, gstRatePct: gst }
}
function purchaseForm(billNo: string, qty: number, rate: number) {
  const f = new FormData()
  f.set('partyId', suppId); f.set('billNo', billNo); f.set('date', '2030-01-10')
  f.set('lines', JSON.stringify([{ itemId, description: 'Widget', qty, unit: 'PCS', rate, gstRatePct: 0 }]))
  return f
}
function invoiceForm(qty: number, rate = 500) {
  const f = new FormData()
  f.set('partyId', custId); f.set('date', '2030-01-12'); f.set('placeOfSupplyState', '33'); f.set('isGst', 'false')
  f.set('lines', JSON.stringify([line(qty, rate)]))
  return f
}
function noteForm(partyId: string, qty: number, rate: number) {
  const f = new FormData()
  f.set('partyId', partyId); f.set('date', '2030-01-14'); f.set('placeOfSupplyState', '33'); f.set('isGst', 'false')
  f.set('lines', JSON.stringify([{ itemId, description: 'Widget', qty, unit: 'PCS', rate, gstRatePct: 0 }]))
  return f
}
const latestInvoice = () => prisma.invoice.findFirstOrThrow({ where: { businessId: bizId }, orderBy: { createdAt: 'desc' } })

async function expectCachesMatchLedger() {
  const it = await item()
  const agg = await prisma.stockLedger.aggregate({ where: { itemId }, _sum: { qtyDelta: true, valueDelta: true } })
  expect(num(it.stockQty)).toBeCloseTo(num(agg._sum.qtyDelta), 3)
  expect(num(it.stockValue)).toBeCloseTo(num(agg._sum.valueDelta), 3)
  if (num(it.stockQty) > 0) expect(num(it.avgCost)).toBeCloseTo(num(it.stockValue) / num(it.stockQty), 3)
}

beforeAll(async () => {
  bizId = (await prisma.business.create({ data: { name: 'SV Biz', stateCode: '33', invoicePrefix: 'SV-', nonGstPrefix: 'SVN-' } })).id
  ctx.businessId = bizId
  custId = (await prisma.party.create({ data: { businessId: bizId, name: 'Cust', type: 'CUSTOMER', stateCode: '33' } })).id
  suppId = (await prisma.party.create({ data: { businessId: bizId, name: 'Supp', type: 'SUPPLIER', stateCode: '33' } })).id
})
afterAll(async () => {
  await prisma.business.deleteMany({ where: { id: bizId } })
})

describe('stock valuation', () => {
  it('opening stock is valued at its cost and sets the average cost', async () => {
    const f = new FormData()
    f.set('name', 'Widget'); f.set('hsnCode', ''); f.set('barcode', ''); f.set('unit', 'PCS'); f.set('salePrice', '500')
    f.set('purchasePrice', '100'); f.set('gstRatePct', '0'); f.set('openingStock', '10'); f.set('lowStockAt', '')
    await run(() => items.createItemAction(idle, f))
    itemId = (await prisma.item.findFirstOrThrow({ where: { businessId: bizId, name: 'Widget' } })).id
    const it = await item()
    expect(num(it.stockValue)).toBe(1000)
    expect(num(it.avgCost)).toBe(100)
    await expectCachesMatchLedger()
  })

  it('a purchase is valued at its taxable value and the average cost follows', async () => {
    await run(() => pur.createPurchaseAction(idle, purchaseForm('B1', 10, 200)))
    const it = await item()
    expect(num(it.stockQty)).toBe(20)
    expect(num(it.stockValue)).toBe(3000)
    expect(num(it.avgCost)).toBe(150)
    expect(num(it.purchasePrice)).toBe(200) // latest rate
    await expectCachesMatchLedger()
  })

  it('a sale is costed at the average cost; cancelling it returns exactly that value even after the cost moved', async () => {
    await run(() => inv.createInvoiceAction(idle, invoiceForm(4)))
    const sale = await latestInvoice()
    let it = await item()
    expect(num(it.stockValue)).toBe(3000 - 4 * 150) // 2400
    const row = await prisma.stockLedger.findFirstOrThrow({ where: { refId: sale.id, reason: 'SALE' } })
    expect(num(row.valueDelta)).toBe(-600)

    // The average cost moves: a dearer purchase arrives before the sale is cancelled
    await run(() => pur.createPurchaseAction(idle, purchaseForm('B2', 4, 400)))
    it = await item()
    expect(num(it.stockQty)).toBe(20)
    expect(num(it.stockValue)).toBe(2400 + 1600)

    const f = new FormData(); f.set('invoiceId', sale.id)
    await run(() => inv.deleteInvoiceAction(f))
    it = await item()
    // The 4 units come back at the 600 they were taken out at, not at today's higher average
    expect(num(it.stockQty)).toBe(24)
    expect(num(it.stockValue)).toBe(4000 + 600)
    await expectCachesMatchLedger()
  })

  it('editing an invoice twice leaves the books consistent', async () => {
    await run(() => inv.createInvoiceAction(idle, invoiceForm(2)))
    const sale = await latestInvoice()
    await run(() => inv.updateInvoiceAction(sale.id, idle, invoiceForm(5)))
    await run(() => inv.updateInvoiceAction(sale.id, idle, invoiceForm(1)))
    const net = await prisma.stockLedger.aggregate({
      where: { refId: sale.id, refType: { in: ['INVOICE', 'INVOICE_EDITED', 'INVOICE_CANCELLED'] } },
      _sum: { qtyDelta: true },
    })
    expect(num(net._sum.qtyDelta)).toBe(-1) // only the final 1 unit is out
    await expectCachesMatchLedger()
  })

  it('editing and cancelling a purchase reverses its value exactly', async () => {
    const before = await item()
    await run(() => pur.createPurchaseAction(idle, purchaseForm('B3', 6, 300)))
    const bill = await prisma.purchase.findFirstOrThrow({ where: { businessId: bizId, billNo: 'B3' } })
    await run(() => pur.updatePurchaseAction(bill.id, idle, purchaseForm('B3', 3, 500)))
    let it = await item()
    expect(num(it.stockQty)).toBe(num(before.stockQty) + 3)
    expect(num(it.stockValue)).toBeCloseTo(num(before.stockValue) + 1500, 3)
    await expectCachesMatchLedger()

    const f = new FormData(); f.set('purchaseId', bill.id)
    await run(() => pur.deletePurchaseAction(f))
    it = await item()
    expect(num(it.stockQty)).toBeCloseTo(num(before.stockQty), 3)
    expect(num(it.stockValue)).toBeCloseTo(num(before.stockValue), 3)
    await expectCachesMatchLedger()
  })

  it('a sales return comes back at average cost; a purchase return goes out at the note value', async () => {
    const start = await item()
    const avg = num(start.avgCost)
    await run(() => cn.createCreditNoteAction(idle, noteForm(custId, 2, 500)))
    const it = await item()
    expect(num(it.stockValue)).toBeCloseTo(num(start.stockValue) + 2 * avg, 3)

    await run(() => dn.createDebitNoteAction(idle, noteForm(suppId, 3, 250)))
    const after = await item()
    // 3 units go back to the supplier at the 250 each the supplier credits
    expect(num(after.stockQty)).toBeCloseTo(num(it.stockQty) - 3, 3)
    expect(num(after.stockValue)).toBeCloseTo(num(it.stockValue) - 750, 3)
    await expectCachesMatchLedger()
  })

  it('a stock correction is valued at average cost', async () => {
    const start = await item()
    const f = new FormData(); f.set('countedQty', String(num(start.stockQty) - 2))
    await items.adjustStockAction(itemId, idle, f)
    const it = await item()
    expect(num(it.stockValue)).toBeCloseTo(num(start.stockValue) - 2 * num(start.avgCost), 3)
    await expectCachesMatchLedger()
  })

  it('selling more than is on hand still values the sale and keeps the caches right', async () => {
    const start = await item()
    await run(() => inv.createInvoiceAction(idle, invoiceForm(num(start.stockQty) + 3)))
    const it = await item()
    expect(num(it.stockQty)).toBeCloseTo(-3, 3)
    await expectCachesMatchLedger()
  })

  it('concurrent sales of one item never lose a movement', async () => {
    const f = new FormData()
    f.set('name', 'Gadget'); f.set('hsnCode', ''); f.set('barcode', ''); f.set('unit', 'PCS'); f.set('salePrice', '50')
    f.set('purchasePrice', '20'); f.set('gstRatePct', '0'); f.set('openingStock', '100'); f.set('lowStockAt', '')
    await run(() => items.createItemAction(idle, f))
    const g = await prisma.item.findFirstOrThrow({ where: { businessId: bizId, name: 'Gadget' } })
    const sell = () => {
      const fd = new FormData()
      fd.set('partyId', custId); fd.set('date', '2030-02-01'); fd.set('placeOfSupplyState', '33'); fd.set('isGst', 'false')
      fd.set('lines', JSON.stringify([{ itemId: g.id, description: 'Gadget', qty: 1, unit: 'PCS', rate: 50, discountPct: 0, gstRatePct: 0 }]))
      return run(() => inv.createInvoiceAction(idle, fd))
    }
    await Promise.all(Array.from({ length: 8 }, sell))
    const after = await prisma.item.findUniqueOrThrow({ where: { id: g.id } })
    expect(num(after.stockQty)).toBe(92)
    expect(num(after.stockValue)).toBe(92 * 20)
  })
})
