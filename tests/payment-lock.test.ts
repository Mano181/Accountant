import 'dotenv/config'
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

vi.mock('next/cache', () => ({ revalidatePath: () => {}, revalidateTag: () => {} }))
const redirects: string[] = []
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { redirects.push(url); throw new Error('NEXT_REDIRECT') },
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
}))

const ctx = { businessId: '', lockedThrough: null as Date | null }
vi.mock('@/lib/tenant', () => ({
  requireBusiness: async () => ({
    userId: 'test-user', role: 'OWNER',
    business: { id: ctx.businessId, name: 'Lock Biz', stateCode: '33', invoicePrefix: 'LK-', nonGstPrefix: 'LKN-', lockedThrough: ctx.lockedThrough },
  }),
}))
vi.mock('@/lib/roles', () => ({
  requireOwnerBusiness: async () => ({ userId: 'test-user', role: 'OWNER', business: { id: ctx.businessId } }),
}))

const { prisma } = await import('@/lib/db')
const inv = await import('@/app/(app)/invoices/actions')
const pur = await import('@/app/(app)/purchases/actions')
const payIn = await import('@/app/(app)/payments/actions')
const payOut = await import('@/app/(app)/payment-outs/actions')
const { verifyLedger } = await import('@/lib/ledger')

const idle = { status: 'idle' } as const
async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try { return await fn() } catch (e) { if (e instanceof Error && e.message === 'NEXT_REDIRECT') return undefined; throw e }
}
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f }

const LOCK = new Date('2031-05-31T00:00:00Z')
const IN_LOCK = '2031-05-20'
const ON_LOCK_DATE = '2031-05-31'
const AFTER_LOCK = '2031-06-05'

let bizId = '', customer = '', supplier = '', itemId = '', invoiceId = '', purchaseId = ''
const counts = async () => ({
  payments: await prisma.payment.count({ where: { businessId: bizId } }),
  purchasePayments: await prisma.purchasePayment.count({ where: { businessId: bizId } }),
})

beforeAll(async () => {
  bizId = (await prisma.business.create({ data: { name: 'Lock Biz', stateCode: '33', invoicePrefix: 'LK-', nonGstPrefix: 'LKN-' } })).id
  ctx.businessId = bizId
  customer = (await prisma.party.create({ data: { businessId: bizId, name: 'Lock Cust', type: 'CUSTOMER', stateCode: '33' } })).id
  supplier = (await prisma.party.create({ data: { businessId: bizId, name: 'Lock Supp', type: 'SUPPLIER', stateCode: '33' } })).id
  itemId = (await prisma.item.create({ data: { businessId: bizId, name: 'Widget', unit: 'PCS', salePrice: '1000', stockQty: '0' } })).id

  // Both documents are dated before the lock is set, so they can be created normally
  await run(() => inv.createInvoiceAction(idle, form({
    partyId: customer, date: '2031-05-10', placeOfSupplyState: '33', isGst: 'false',
    lines: JSON.stringify([{ itemId, description: 'Widget', qty: 1, unit: 'PCS', rate: 1000, discountPct: 0, gstRatePct: 0 }]),
  })))
  invoiceId = (await prisma.invoice.findFirstOrThrow({ where: { businessId: bizId } })).id
  await run(() => pur.createPurchaseAction(idle, form({
    partyId: supplier, billNo: 'LK-B1', date: '2031-05-10',
    lines: JSON.stringify([{ itemId, description: 'Widget', hsnCode: '8414', qty: 2, unit: 'PCS', rate: 500, gstRatePct: 0 }]),
  })))
  purchaseId = (await prisma.purchase.findFirstOrThrow({ where: { businessId: bizId } })).id
})
afterAll(async () => { await prisma.business.deleteMany({ where: { id: bizId } }) })

describe('payments in a locked period', () => {
  it('refuses a payment on an invoice dated inside the lock, on the lock date included', async () => {
    ctx.lockedThrough = LOCK
    const before = await counts()
    for (const date of [IN_LOCK, ON_LOCK_DATE]) {
      const r = await inv.recordPaymentAction(idle, form({ invoiceId, date, amount: '400', mode: 'CASH' }))
      expect(r.status).toBe('error')
      expect(r.status === 'error' && r.message).toMatch(/Books are locked up to/)
    }
    expect(await counts()).toEqual(before)
    const i = await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } })
    expect(i.status).toBe('UNPAID')
    expect(Number(i.amountPaid)).toBe(0)
  })

  it('refuses a customer party payment inside the lock and writes nothing', async () => {
    const before = await counts()
    const r = await inv.receivePartyPaymentAction(idle, form({ partyId: customer, date: IN_LOCK, amount: '400', mode: 'CASH' }))
    expect(r.status).toBe('error')
    expect(await counts()).toEqual(before)
  })

  it('refuses a standalone Money in inside the lock and writes nothing', async () => {
    const before = await counts()
    const r = await payIn.createPaymentAction(idle, form({ partyId: customer, date: IN_LOCK, amount: '400', mode: 'CASH', autoAllocate: '1' }))
    expect(r.status).toBe('error')
    expect(await counts()).toEqual(before)
  })

  it('refuses a payment on a purchase bill inside the lock', async () => {
    const before = await counts()
    const r = await pur.recordPurchasePaymentAction(idle, form({ purchaseId, date: IN_LOCK, amount: '400', mode: 'CASH' }))
    expect(r.status).toBe('error')
    expect(await counts()).toEqual(before)
    const p = await prisma.purchase.findUniqueOrThrow({ where: { id: purchaseId } })
    expect(p.status).toBe('UNPAID')
  })

  it('refuses a supplier party payment and a standalone Money out inside the lock', async () => {
    const before = await counts()
    const a = await pur.paySupplierAction(idle, form({ partyId: supplier, date: IN_LOCK, amount: '400', mode: 'CASH' }))
    expect(a.status).toBe('error')
    const b = await payOut.createPurchasePaymentAction(idle, form({ partyId: supplier, date: IN_LOCK, amount: '400', mode: 'CASH', autoAllocate: '1' }))
    expect(b.status).toBe('error')
    expect(await counts()).toEqual(before)
  })

  it('allows every kind of payment dated after the lock, and the books stay sound', async () => {
    const r1 = await inv.recordPaymentAction(idle, form({ invoiceId, date: AFTER_LOCK, amount: '300', mode: 'CASH' }))
    expect(r1.status).toBe('success')
    const r2 = await inv.receivePartyPaymentAction(idle, form({ partyId: customer, date: AFTER_LOCK, amount: '200', mode: 'CASH' }))
    expect(r2.status).toBe('success')
    await run(() => payIn.createPaymentAction(idle, form({ partyId: customer, date: AFTER_LOCK, amount: '100', mode: 'CASH', autoAllocate: '1' })))
    const i = await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } })
    expect(Number(i.amountPaid)).toBe(600)

    const r3 = await pur.recordPurchasePaymentAction(idle, form({ purchaseId, date: AFTER_LOCK, amount: '300', mode: 'CASH' }))
    expect(r3.status).toBe('success')
    const r4 = await pur.paySupplierAction(idle, form({ partyId: supplier, date: AFTER_LOCK, amount: '200', mode: 'CASH' }))
    expect(r4.status).toBe('success')
    await run(() => payOut.createPurchasePaymentAction(idle, form({ partyId: supplier, date: AFTER_LOCK, amount: '100', mode: 'CASH', autoAllocate: '1' })))
    const p = await prisma.purchase.findUniqueOrThrow({ where: { id: purchaseId } })
    expect(Number(p.amountPaid)).toBe(600)

    expect(await verifyLedger(bizId)).toEqual([])
  })

  it('accepts a back-dated payment again once the lock is cleared', async () => {
    ctx.lockedThrough = null
    const r = await inv.recordPaymentAction(idle, form({ invoiceId, date: IN_LOCK, amount: '100', mode: 'CASH' }))
    expect(r.status).toBe('success')
    expect(await verifyLedger(bizId)).toEqual([])
  })
})
