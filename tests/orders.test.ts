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
    business: { id: ctx.businessId, name: 'Order Biz', stateCode: '33', invoicePrefix: 'OB-', nonGstPrefix: 'OBN-', lockedThrough: null },
  }),
}))

const { prisma } = await import('@/lib/db')
const so = await import('@/app/(app)/sale-orders/actions')
const po = await import('@/app/(app)/purchase-orders/actions')
const inv = await import('@/app/(app)/invoices/actions')
const pur = await import('@/app/(app)/purchases/actions')
const est = await import('@/app/(app)/estimates/actions')
const items = await import('@/app/(app)/items/actions')
const parties = await import('@/app/(app)/parties/actions')
const { balanceSheet } = await import('@/lib/reports')
const { verifyLedger } = await import('@/lib/ledger')

const idle = { status: 'idle' } as const
async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try { return await fn() } catch (e) { if (e instanceof Error && e.message === 'NEXT_REDIRECT') return undefined; throw e }
}
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f }
const message = (r: unknown) => (r && typeof r === 'object' && 'message' in r ? String((r as { message: string }).message) : '')

let bizId = '', otherBizId = '', custA = '', custB = '', supp = '', suppB = '', itemX = ''
const D = (day: number) => `2032-03-${String(day).padStart(2, '0')}`

const soLines = JSON.stringify([
  { itemId: '', description: 'PLACEHOLDER', hsnCode: '', qty: 10, unit: 'PCS', rate: 200, discountPct: 0, gstRatePct: 18 },
  { description: 'Delivery', hsnCode: '', qty: 1, unit: 'PCS', rate: 100, discountPct: 0, gstRatePct: 18 },
])
const orderLines = () => JSON.parse(soLines).map((l: { description: string }, i: number) => (i === 0 ? { ...l, itemId: itemX, description: 'X' } : l))
const invLines = (xQty: number, delivery = 0) =>
  JSON.stringify([
    ...(xQty ? [{ itemId: itemX, description: 'X', hsnCode: '', qty: xQty, unit: 'PCS', rate: 200, discountPct: 0, gstRatePct: 18 }] : []),
    ...(delivery ? [{ description: 'Delivery', hsnCode: '', qty: delivery, unit: 'PCS', rate: 100, discountPct: 0, gstRatePct: 18 }] : []),
  ])

const stockQty = async () => Number((await prisma.item.findUniqueOrThrow({ where: { id: itemX } })).stockQty)
const order = (id: string) => prisma.saleOrder.findUniqueOrThrow({ where: { id }, include: { lines: { orderBy: { id: 'asc' } } } })
const done = async (id: string) => (await order(id)).lines.map((l) => Number(l.fulfilledQty))
const newInvoice = async (orderId: string, xQty: number, delivery = 0, party = custA) => {
  const r = await inv.createInvoiceAction(idle, form({ partyId: party, date: D(5), placeOfSupplyState: '33', isGst: 'true', saleOrderId: orderId, lines: invLines(xQty, delivery) })).catch((e: Error) => {
    if (e.message === 'NEXT_REDIRECT') return undefined
    throw e
  })
  return r
}

beforeAll(async () => {
  bizId = (await prisma.business.create({ data: { name: 'Order Biz', stateCode: '33', invoicePrefix: 'OB-', nonGstPrefix: 'OBN-' } })).id
  otherBizId = (await prisma.business.create({ data: { name: 'Other Biz', stateCode: '33' } })).id
  ctx.businessId = bizId
  await run(() => parties.createPartyAction(idle, form({ type: 'CUSTOMER', name: 'Cust A', stateCode: '33' })))
  await run(() => parties.createPartyAction(idle, form({ type: 'CUSTOMER', name: 'Cust B', stateCode: '33' })))
  await run(() => parties.createPartyAction(idle, form({ type: 'SUPPLIER', name: 'Supp', stateCode: '33' })))
  await run(() => parties.createPartyAction(idle, form({ type: 'SUPPLIER', name: 'Supp B', stateCode: '33' })))
  const find = async (name: string) => (await prisma.party.findFirstOrThrow({ where: { businessId: bizId, name } })).id
  custA = await find('Cust A'); custB = await find('Cust B'); supp = await find('Supp'); suppB = await find('Supp B')
  await run(() => items.createItemAction(idle, form({ name: 'X', hsnCode: '8414', barcode: '', unit: 'PCS', salePrice: '200', purchasePrice: '100', gstRatePct: '18', openingStock: '100', lowStockAt: '' })))
  itemX = (await prisma.item.findFirstOrThrow({ where: { businessId: bizId, name: 'X' } })).id
})
afterAll(async () => {
  await prisma.business.deleteMany({ where: { id: { in: [bizId, otherBizId] } } })
})

describe('sale orders', () => {
  let orderId = '', firstInvoice = '', secondInvoice = ''

  it('an order is a promise: no stock, no books, a numbered document', async () => {
    const stockBefore = await stockQty()
    const entriesBefore = await prisma.journalEntry.count({ where: { businessId: bizId } })
    await run(() => so.createSaleOrderAction(idle, form({ partyId: custA, date: D(1), isGst: 'true', placeOfSupplyState: '33', expectedDate: D(20), lines: JSON.stringify(orderLines()) })))
    const created = await prisma.saleOrder.findFirstOrThrow({ where: { businessId: bizId } })
    orderId = created.id
    expect(created.number).toMatch(/^SO\/\d\d-\d\d\/0001$/)
    expect(created.status).toBe('OPEN')
    expect(Number(created.total)).toBe(2478) // (10 x 200 + 100) at 18% GST
    expect(await stockQty()).toBe(stockBefore)
    expect(await prisma.journalEntry.count({ where: { businessId: bizId } })).toBe(entriesBefore)
  })

  it('billing part of it leaves it partly billed, with the rest still pending', async () => {
    await newInvoice(orderId, 4)
    firstInvoice = (await prisma.invoice.findFirstOrThrow({ where: { saleOrderId: orderId } })).id
    expect((await order(orderId)).status).toBe('PARTIAL')
    expect(await done(orderId)).toEqual([4, 0])
    expect(await stockQty()).toBe(96) // the invoice moved stock; the order itself did not
  })

  it('billing the rest completes it, and a completed order cannot be billed again', async () => {
    await newInvoice(orderId, 6, 1)
    secondInvoice = (await prisma.invoice.findFirstOrThrow({ where: { saleOrderId: orderId }, orderBy: { createdAt: 'desc' } })).id
    expect((await order(orderId)).status).toBe('CLOSED')
    expect(await done(orderId)).toEqual([10, 1])
    const again = await inv.createInvoiceAction(idle, form({ partyId: custA, date: D(6), placeOfSupplyState: '33', isGst: 'true', saleOrderId: orderId, lines: invLines(1) }))
    expect(again.status).toBe('error')
    expect(message(again)).toMatch(/fully billed/)
  })

  it('cancelling an invoice puts its quantities back on the order', async () => {
    await run(() => inv.deleteInvoiceAction(form({ invoiceId: secondInvoice })))
    expect((await order(orderId)).status).toBe('PARTIAL')
    expect(await done(orderId)).toEqual([4, 0])
  })

  it('editing an invoice moves the order with it', async () => {
    await run(() => inv.updateInvoiceAction(firstInvoice, idle, form({ partyId: custA, date: D(5), placeOfSupplyState: '33', isGst: 'true', lines: invLines(7) })))
    expect(await done(orderId)).toEqual([7, 0])
    expect((await order(orderId)).status).toBe('PARTIAL')
  })

  it('billing more than was ordered never counts past the order', async () => {
    await newInvoice(orderId, 20, 1)
    const o = await order(orderId)
    expect(o.status).toBe('CLOSED')
    expect(await done(orderId)).toEqual([10, 1])
  })

  it('an invoice can only bill its own customer\'s order', async () => {
    await run(() => so.createSaleOrderAction(idle, form({ partyId: custA, date: D(2), isGst: 'true', placeOfSupplyState: '33', lines: JSON.stringify(orderLines()) })))
    const second = await prisma.saleOrder.findFirstOrThrow({ where: { businessId: bizId, partyId: custA }, orderBy: { createdAt: 'desc' } })
    expect(second.number).toMatch(/0002$/)
    const r = await inv.createInvoiceAction(idle, form({ partyId: custB, date: D(6), placeOfSupplyState: '33', isGst: 'true', saleOrderId: second.id, lines: invLines(1) }))
    expect(r.status).toBe('error')
    expect(message(r)).toMatch(/different customer/)
  })

  it('another business\'s order cannot be billed or even seen', async () => {
    const foreign = await prisma.saleOrder.create({
      data: { businessId: otherBizId, partyId: (await prisma.party.create({ data: { businessId: otherBizId, name: 'Theirs', type: 'CUSTOMER' } })).id, number: 'SO/32-33/0001', date: new Date(`${D(1)}T00:00:00Z`), subTotal: '100', total: '100' },
    })
    const r = await inv.createInvoiceAction(idle, form({ partyId: custA, date: D(6), placeOfSupplyState: '33', isGst: 'true', saleOrderId: foreign.id, lines: invLines(1) }))
    expect(r.status).toBe('error')
    expect(message(r)).toMatch(/no longer exists/)
    await run(() => so.cancelSaleOrderAction(form({ orderId: foreign.id })))
    await run(() => so.deleteSaleOrderAction(form({ orderId: foreign.id })))
    expect(await prisma.saleOrder.findUniqueOrThrow({ where: { id: foreign.id } }).then((o) => o.status)).toBe('OPEN')
    expect(await prisma.saleOrder.count({ where: { id: foreign.id } })).toBe(1)
  })

  it('a cancelled order refuses invoices and stays cancelled as its invoices change; reopening works it out again', async () => {
    const target = await prisma.saleOrder.findFirstOrThrow({ where: { businessId: bizId, number: { endsWith: '0002' } } })
    await run(() => so.cancelSaleOrderAction(form({ orderId: target.id })))
    expect((await order(target.id)).status).toBe('CANCELLED')
    const r = await inv.createInvoiceAction(idle, form({ partyId: custA, date: D(6), placeOfSupplyState: '33', isGst: 'true', saleOrderId: target.id, lines: invLines(1) }))
    expect(message(r)).toMatch(/cancelled/)
    await run(() => so.reopenSaleOrderAction(form({ orderId: target.id })))
    expect((await order(target.id)).status).toBe('OPEN')
  })

  it('an order that has been billed cannot be deleted; a fresh one can', async () => {
    await run(() => so.deleteSaleOrderAction(form({ orderId })))
    expect(await prisma.saleOrder.count({ where: { id: orderId } })).toBe(1)
    const fresh = await prisma.saleOrder.findFirstOrThrow({ where: { businessId: bizId, number: { endsWith: '0002' } } })
    await run(() => so.deleteSaleOrderAction(form({ orderId: fresh.id })))
    expect(await prisma.saleOrder.count({ where: { id: fresh.id } })).toBe(0)
  })

  it('a completed order refuses edits', async () => {
    const changed = JSON.stringify([{ ...orderLines()[0], qty: 8 }, orderLines()[1]])
    await run(() => so.updateSaleOrderAction(orderId, idle, form({ partyId: custA, date: D(1), isGst: 'true', placeOfSupplyState: '33', lines: changed })))
    expect(Number((await order(orderId)).lines[0].qty)).toBe(10)
  })
})

describe('editing a partly billed order', () => {
  it('keeps what is billed, and lowering the quantity to that completes it', async () => {
    const lines = (qty: number) => JSON.stringify([{ ...orderLines()[0], qty }])
    await run(() => so.createSaleOrderAction(idle, form({ partyId: custB, date: D(3), isGst: 'true', placeOfSupplyState: '33', lines: lines(10) })))
    const o = await prisma.saleOrder.findFirstOrThrow({ where: { businessId: bizId, partyId: custB }, orderBy: { createdAt: 'desc' } })
    await run(() => inv.createInvoiceAction(idle, form({ partyId: custB, date: D(6), placeOfSupplyState: '33', isGst: 'true', saleOrderId: o.id, lines: invLines(4) })))
    expect(await done(o.id)).toEqual([4])

    await run(() => so.updateSaleOrderAction(o.id, idle, form({ partyId: custB, date: D(3), isGst: 'true', placeOfSupplyState: '33', lines: lines(6) })))
    expect(await done(o.id)).toEqual([4])
    expect((await order(o.id)).status).toBe('PARTIAL')

    await run(() => so.updateSaleOrderAction(o.id, idle, form({ partyId: custB, date: D(3), isGst: 'true', placeOfSupplyState: '33', lines: lines(4) })))
    expect(await done(o.id)).toEqual([4])
    expect((await order(o.id)).status).toBe('CLOSED')
  })
})

describe('estimate to sale order', () => {
  it('becomes an order once, with its lines', async () => {
    await run(() => est.createEstimateAction(idle, form({ partyId: custB, date: D(7), isGst: 'true', placeOfSupplyState: '33', lines: JSON.stringify([{ itemId: itemX, description: 'X', hsnCode: '', qty: 3, unit: 'PCS', rate: 200, discountPct: 0, gstRatePct: 18 }]) })))
    const estimate = await prisma.estimate.findFirstOrThrow({ where: { businessId: bizId } })
    const before = await prisma.saleOrder.count({ where: { businessId: bizId, partyId: custB } })
    await run(() => est.convertEstimateToSaleOrderAction(form({ estimateId: estimate.id })))
    const created = await prisma.saleOrder.findFirstOrThrow({ where: { businessId: bizId, partyId: custB }, orderBy: { createdAt: 'desc' }, include: { lines: true } })
    expect(created.status).toBe('OPEN')
    expect(Number(created.lines[0].qty)).toBe(3)
    expect(Number(created.total)).toBe(Number(estimate.total))
    expect((await prisma.estimate.findUniqueOrThrow({ where: { id: estimate.id } })).status).toBe('ACCEPTED')

    await run(() => est.convertEstimateToSaleOrderAction(form({ estimateId: estimate.id })))
    expect(await prisma.saleOrder.count({ where: { businessId: bizId, partyId: custB } })).toBe(before + 1)
  })
})

describe('purchase orders', () => {
  let orderId = ''
  const poLines = () => JSON.stringify([{ itemId: itemX, description: 'X', hsnCode: '', qty: 20, unit: 'PCS', rate: 100, gstRatePct: 18 }])
  const bill = (billNo: string, qty: number, party = supp, purchaseOrderId = orderId) =>
    pur.createPurchaseAction(idle, form({ partyId: party, billNo, date: D(10), purchaseOrderId, lines: JSON.stringify([{ itemId: itemX, description: 'X', hsnCode: '', qty, unit: 'PCS', rate: 100, gstRatePct: 18 }]) }))
      .catch((e: Error) => { if (e.message === 'NEXT_REDIRECT') return undefined; throw e })
  const poOrder = () => prisma.purchaseOrder.findUniqueOrThrow({ where: { id: orderId }, include: { lines: true } })

  it('is a promise to buy: stock does not change until the bill is recorded', async () => {
    const before = await stockQty()
    await run(() => po.createPurchaseOrderAction(idle, form({ partyId: supp, date: D(8), expectedDate: D(15), placeOfSupplyState: '33', lines: poLines() })))
    const created = await prisma.purchaseOrder.findFirstOrThrow({ where: { businessId: bizId } })
    orderId = created.id
    expect(created.number).toMatch(/^PO\/\d\d-\d\d\/0001$/)
    expect(Number(created.total)).toBe(2360)
    expect(await stockQty()).toBe(before)
  })

  it('receiving part, then the rest', async () => {
    await bill('S-1', 12)
    expect((await poOrder()).status).toBe('PARTIAL')
    expect(Number((await poOrder()).lines[0].fulfilledQty)).toBe(12)
    await bill('S-2', 8)
    expect((await poOrder()).status).toBe('CLOSED')
    const again = await pur.createPurchaseAction(idle, form({ partyId: supp, billNo: 'S-3', date: D(11), purchaseOrderId: orderId, lines: JSON.stringify([{ itemId: itemX, description: 'X', hsnCode: '', qty: 1, unit: 'PCS', rate: 100, gstRatePct: 18 }]) }))
    expect(message(again)).toMatch(/fully received/)
  })

  it('cancelling a bill puts its quantity back on the order', async () => {
    const second = await prisma.purchase.findFirstOrThrow({ where: { businessId: bizId, billNo: 'S-2' } })
    await run(() => pur.deletePurchaseAction(form({ purchaseId: second.id })))
    expect((await poOrder()).status).toBe('PARTIAL')
    expect(Number((await poOrder()).lines[0].fulfilledQty)).toBe(12)
  })

  it('a bill must come from the order\'s own supplier', async () => {
    const r = await pur.createPurchaseAction(idle, form({ partyId: suppB, billNo: 'W-1', date: D(12), purchaseOrderId: orderId, lines: JSON.stringify([{ itemId: itemX, description: 'X', hsnCode: '', qty: 1, unit: 'PCS', rate: 100, gstRatePct: 18 }]) }))
    expect(message(r)).toMatch(/different supplier/)
  })

  it('an order with bills against it cannot be deleted', async () => {
    await run(() => po.deletePurchaseOrderAction(form({ orderId })))
    expect(await prisma.purchaseOrder.count({ where: { id: orderId } })).toBe(1)
  })
})

describe('orders never disturb the books', () => {
  it('the ledger matches the documents and the balance sheet balances', async () => {
    expect(await verifyLedger(bizId)).toEqual([])
    expect((await balanceSheet(bizId, new Date('2033-01-01T00:00:00Z'))).balanced).toBe(true)
  })
})
