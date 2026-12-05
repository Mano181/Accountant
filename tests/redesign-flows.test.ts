import 'dotenv/config'
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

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
    business: { id: ctx.businessId, name: 'R3 Biz', stateCode: '33', invoicePrefix: 'R3-', nonGstPrefix: 'R3N-', lockedThrough: ctx.lockedThrough },
  }),
}))

const { prisma } = await import('@/lib/db')
const inv = await import('@/app/(app)/invoices/actions')
const pur = await import('@/app/(app)/purchases/actions')
const est = await import('@/app/(app)/estimates/actions')
const itemActions = await import('@/app/(app)/items/actions')
const partyActions = await import('@/app/(app)/parties/actions')
const { verifyLedger } = await import('@/lib/ledger')
const { accountBalances } = await import('@/lib/accounts')

const idle = { status: 'idle' } as const
async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try { return await fn() } catch (e) { if (e instanceof Error && e.message === 'NEXT_REDIRECT') return undefined; throw e }
}
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f }

let bizId = '', cust = '', supp = '', itemId = ''
const lines = (qty: number, rate: number) => JSON.stringify([{ itemId, description: 'Widget', hsnCode: '8414', qty, unit: 'PCS', rate, discountPct: 0, gstRatePct: 0 }])
const purLines = (qty: number, rate: number) => JSON.stringify([{ itemId, description: 'Widget', hsnCode: '8414', qty, unit: 'PCS', rate, gstRatePct: 0 }])
const base = (extra: Record<string, string> = {}) => form({ partyId: cust, date: '2031-05-10', placeOfSupplyState: '33', isGst: 'true', lines: lines(1, 1000), ...extra })
const lastInvoice = () => prisma.invoice.findFirstOrThrow({ where: { businessId: bizId }, orderBy: { createdAt: 'desc' } })

beforeAll(async () => {
  bizId = (await prisma.business.create({ data: { name: 'R3 Biz', stateCode: '33', invoicePrefix: 'R3-', nonGstPrefix: 'R3N-' } })).id
  ctx.businessId = bizId
  cust = (await prisma.party.create({ data: { businessId: bizId, name: 'R3 Cust', type: 'CUSTOMER', stateCode: '33' } })).id
  supp = (await prisma.party.create({ data: { businessId: bizId, name: 'R3 Supp', type: 'SUPPLIER', stateCode: '33' } })).id
  itemId = (await prisma.item.create({ data: { businessId: bizId, name: 'Widget', unit: 'PCS', salePrice: '1000', stockQty: '100' } })).id
})
afterAll(async () => { await prisma.business.deleteMany({ where: { id: bizId } }) })

describe('received now on a new invoice', () => {
  it('full payment: PAID, one allocation, cash account up, ledger sound', async () => {
    await run(() => inv.createInvoiceAction(idle, base({ receivedNow: '1', receivedMode: 'CASH' })))
    const i = await lastInvoice()
    expect(i.status).toBe('PAID')
    expect(Number(i.amountPaid)).toBe(1000)
    const allocs = await prisma.paymentAllocation.findMany({ where: { invoiceId: i.id } })
    expect(allocs).toHaveLength(1)
    const pay = await prisma.payment.findUniqueOrThrow({ where: { id: allocs[0].paymentId } })
    expect(pay.partyId).toBe(cust)
    expect(pay.date.toISOString().slice(0, 10)).toBe('2031-05-10')
    const summary = await accountBalances(bizId)
    expect(summary.cash.toNumber()).toBe(1000)
    expect(await verifyLedger(bizId)).toEqual([])
  })

  it('partial payment: PARTIAL with the rest due', async () => {
    await run(() => inv.createInvoiceAction(idle, base({ receivedNow: '1', receivedAmount: '400', receivedMode: 'CASH' })))
    const i = await lastInvoice()
    expect(i.status).toBe('PARTIAL')
    expect(Number(i.amountPaid)).toBe(400)
    expect(await verifyLedger(bizId)).toEqual([])
  })

  it('without the tick nothing is recorded', async () => {
    const before = await prisma.payment.count({ where: { businessId: bizId } })
    await run(() => inv.createInvoiceAction(idle, base()))
    expect((await lastInvoice()).status).toBe('UNPAID')
    expect(await prisma.payment.count({ where: { businessId: bizId } })).toBe(before)
  })

  it('more than the total is refused and writes nothing', async () => {
    const [invs, pays] = [await prisma.invoice.count({ where: { businessId: bizId } }), await prisma.payment.count({ where: { businessId: bizId } })]
    const r = await run(() => inv.createInvoiceAction(idle, base({ receivedNow: '1', receivedAmount: '1001' })))
    expect(r?.status).toBe('error')
    expect(await prisma.invoice.count({ where: { businessId: bizId } })).toBe(invs)
    expect(await prisma.payment.count({ where: { businessId: bizId } })).toBe(pays)
  })

  it('a cheque stays RECEIVED and is not money in the bank until cleared', async () => {
    const before = (await accountBalances(bizId)).bank.toNumber()
    await run(() => inv.createInvoiceAction(idle, base({ receivedNow: '1', receivedMode: 'CHEQUE', receivedReference: '000777' })))
    const i = await lastInvoice()
    expect(i.status).toBe('PAID')
    const alloc = await prisma.paymentAllocation.findFirstOrThrow({ where: { invoiceId: i.id }, include: { payment: true } })
    expect(alloc.payment.chequeStatus).toBe('RECEIVED')
    const s = await accountBalances(bizId)
    expect(s.bank.toNumber()).toBe(before)
    expect(s.chequesInHand.toNumber()).toBe(1000)
    expect(await verifyLedger(bizId)).toEqual([])
  })

  it('a walk-in invoice can be received now', async () => {
    await run(() => inv.createInvoiceAction(idle, base({ partyId: '', receivedNow: '1', receivedMode: 'UPI' })))
    const i = await lastInvoice()
    expect(i.partyId).toBeNull()
    expect(i.status).toBe('PAID')
    const alloc = await prisma.paymentAllocation.findFirstOrThrow({ where: { invoiceId: i.id }, include: { payment: true } })
    expect(alloc.payment.partyId).toBeNull()
    expect(await verifyLedger(bizId)).toEqual([])
  })

  it('a locked period refuses the whole thing: no invoice, no payment', async () => {
    ctx.lockedThrough = new Date('2031-05-31T00:00:00Z')
    try {
      const [invs, pays] = [await prisma.invoice.count({ where: { businessId: bizId } }), await prisma.payment.count({ where: { businessId: bizId } })]
      const r = await run(() => inv.createInvoiceAction(idle, base({ receivedNow: '1' })))
      expect(r?.status).toBe('error')
      expect(await prisma.invoice.count({ where: { businessId: bizId } })).toBe(invs)
      expect(await prisma.payment.count({ where: { businessId: bizId } })).toBe(pays)
    } finally { ctx.lockedThrough = null }
  })
})

describe('paid now on a new purchase', () => {
  it('pays part of the bill from the bank, and a cheque to the supplier is ISSUED', async () => {
    await run(() => pur.createPurchaseAction(idle, form({ partyId: supp, billNo: 'B-1', date: '2031-05-11', lines: purLines(2, 500), paidNow: '1', paidAmount: '300', paidMode: 'BANK' })))
    const p = await prisma.purchase.findFirstOrThrow({ where: { businessId: bizId, billNo: 'B-1' } })
    expect(p.status).toBe('PARTIAL')
    expect(Number(p.amountPaid)).toBe(300)
    expect(await prisma.purchasePaymentAllocation.count({ where: { purchaseId: p.id } })).toBe(1)

    await run(() => pur.createPurchaseAction(idle, form({ partyId: supp, billNo: 'B-2', date: '2031-05-11', lines: purLines(1, 500), paidNow: '1', paidMode: 'CHEQUE', paidReference: '55' })))
    const p2 = await prisma.purchase.findFirstOrThrow({ where: { businessId: bizId, billNo: 'B-2' } })
    expect(p2.status).toBe('PAID')
    const alloc = await prisma.purchasePaymentAllocation.findFirstOrThrow({ where: { purchaseId: p2.id }, include: { payment: true } })
    expect(alloc.payment.chequeStatus).toBe('ISSUED')
    expect(await verifyLedger(bizId)).toEqual([])
  })

  it('more than the total is refused and writes nothing', async () => {
    const r = await run(() => pur.createPurchaseAction(idle, form({ partyId: supp, billNo: 'B-3', date: '2031-05-11', lines: purLines(1, 500), paidNow: '1', paidAmount: '501' })))
    expect(r?.status).toBe('error')
    expect(await prisma.purchase.count({ where: { businessId: bizId, billNo: 'B-3' } })).toBe(0)
  })
})

describe('quickCreateItemAction', () => {
  it('opening stock gets a stock ledger row, cached qty and value, and a journal entry', async () => {
    const r = await itemActions.quickCreateItemAction({ name: 'Quick bolt', salePrice: '25', gstRatePct: '18', hsnCode: '7318', unit: 'PCS', openingStock: '10', purchasePrice: '12' })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const item = await prisma.item.findUniqueOrThrow({ where: { id: r.item.id } })
    expect(Number(item.stockQty)).toBe(10)
    expect(Number(item.stockValue)).toBe(120)
    expect(Number(item.avgCost)).toBe(12)
    const row = await prisma.stockLedger.findFirstOrThrow({ where: { itemId: item.id } })
    expect(row.reason).toBe('OPENING')
    expect(Number(row.valueDelta)).toBe(120)
    expect(await prisma.journalEntry.count({ where: { businessId: bizId, sourceType: 'STOCK_MOVE', sourceId: row.id } })).toBe(1)
    expect(await verifyLedger(bizId)).toEqual([])
  })

  it('staff cannot set a cost: opening stock starts at zero value', async () => {
    ctx.role = 'STAFF'
    try {
      const r = await itemActions.quickCreateItemAction({ name: 'Staff nut', salePrice: '5', openingStock: '4', purchasePrice: '2' })
      expect(r.ok).toBe(true)
      if (!r.ok) return
      const item = await prisma.item.findUniqueOrThrow({ where: { id: r.item.id } })
      expect(item.purchasePrice).toBeNull()
      expect(Number(item.stockValue)).toBe(0)
      expect(r.item.purchasePrice).toBe('')
    } finally { ctx.role = 'OWNER' }
  })

  it('rejects a bad HSN and an empty name, creating nothing', async () => {
    const before = await prisma.item.count({ where: { businessId: bizId } })
    expect((await itemActions.quickCreateItemAction({ name: 'Bad hsn', hsnCode: '12' })).ok).toBe(false)
    expect((await itemActions.quickCreateItemAction({ name: '  ' })).ok).toBe(false)
    expect(await prisma.item.count({ where: { businessId: bizId } })).toBe(before)
  })
})

describe('quickCreatePartyAction with GSTIN', () => {
  it('a valid GSTIN is stored and selects the state', async () => {
    const r = await partyActions.quickCreatePartyAction({ name: 'GST Party', gstin: '27AAPFU0939F1ZV', type: 'CUSTOMER' })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.party.gstin).toBe('27AAPFU0939F1ZV')
    expect(r.party.stateCode).toBe('27')
  })

  it('an invalid GSTIN is rejected and nothing is created', async () => {
    const r = await partyActions.quickCreatePartyAction({ name: 'Bad GST', gstin: '27AAPFU0939F1ZX', type: 'CUSTOMER' })
    expect(r.ok).toBe(false)
    expect(await prisma.party.count({ where: { businessId: bizId, name: 'Bad GST' } })).toBe(0)
  })

  it('a GSTIN that disagrees with the chosen state is rejected', async () => {
    const r = await partyActions.quickCreatePartyAction({ name: 'Mismatch', gstin: '27AAPFU0939F1ZV', stateCode: '33', type: 'CUSTOMER' })
    expect(r.ok).toBe(false)
  })
})

describe('estimate to invoice by review', () => {
  it('saving the prefilled invoice marks the estimate accepted, once', async () => {
    await run(() => est.createEstimateAction(idle, form({ partyId: cust, date: '2031-05-10', placeOfSupplyState: '33', isGst: 'true', lines: lines(2, 100) })))
    const e = await prisma.estimate.findFirstOrThrow({ where: { businessId: bizId }, orderBy: { createdAt: 'desc' } })
    expect(e.status).not.toBe('ACCEPTED')
    await run(() => inv.createInvoiceAction(idle, base({ lines: lines(2, 100), estimateId: e.id })))
    expect((await prisma.estimate.findUniqueOrThrow({ where: { id: e.id } })).status).toBe('ACCEPTED')
    const again = await run(() => inv.createInvoiceAction(idle, base({ lines: lines(2, 100), estimateId: e.id })))
    expect(again?.status).toBe('error')
    expect(await prisma.auditLog.count({ where: { businessId: bizId, action: 'estimate.convert', entityId: e.id } })).toBe(1)
  })

  it('a failed create (period lock) leaves the estimate unconverted', async () => {
    await run(() => est.createEstimateAction(idle, form({ partyId: cust, date: '2031-05-10', placeOfSupplyState: '33', isGst: 'true', lines: lines(1, 100) })))
    const e = await prisma.estimate.findFirstOrThrow({ where: { businessId: bizId }, orderBy: { createdAt: 'desc' } })
    ctx.lockedThrough = new Date('2031-05-31T00:00:00Z')
    try {
      const r = await run(() => inv.createInvoiceAction(idle, base({ estimateId: e.id })))
      expect(r?.status).toBe('error')
    } finally { ctx.lockedThrough = null }
    expect((await prisma.estimate.findUniqueOrThrow({ where: { id: e.id } })).status).not.toBe('ACCEPTED')
  })
})

describe('save intent redirects', () => {
  it('print goes to the detail page with ?then=print, new back to the form', async () => {
    redirects.length = 0
    await run(() => inv.createInvoiceAction(idle, base({ intent: 'print' })))
    expect(redirects.at(-1)).toMatch(/^\/invoices\/[^?]+\?then=print$/)
    await run(() => inv.createInvoiceAction(idle, base({ intent: 'new' })))
    expect(redirects.at(-1)).toBe('/invoices/new?success=invoice-created')
  })
})
