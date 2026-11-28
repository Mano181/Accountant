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
    userId: 'test-user',
    role: 'OWNER',
    business: { id: ctx.businessId, name: 'P4 Biz', stateCode: '33', invoicePrefix: 'P4-', nonGstPrefix: 'P4N-', lockedThrough: null },
  }),
}))

const { prisma } = await import('@/lib/db')
const inv = await import('@/app/(app)/invoices/actions')
const pur = await import('@/app/(app)/purchases/actions')

const idle = { status: 'idle' } as const
async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try { return await fn() } catch (e) { if (e instanceof Error && e.message === 'NEXT_REDIRECT') return undefined; throw e }
}

let bizId = '', partyId = '', supplierId = ''
function invoiceForm(extra: Record<string, string> = {}) {
  const f = new FormData()
  f.set('partyId', partyId); f.set('date', '2030-06-05'); f.set('placeOfSupplyState', '33'); f.set('isGst', 'true')
  f.set('lines', JSON.stringify([{ description: 'Fans', hsnCode: '8414', qty: 1, unit: 'PCS', rate: 60000, discountPct: 0, gstRatePct: 18 }]))
  for (const [k, v] of Object.entries(extra)) f.set(k, v)
  return f
}

beforeAll(async () => {
  bizId = (await prisma.business.create({ data: { name: 'P4 Biz', stateCode: '33', invoicePrefix: 'P4-', nonGstPrefix: 'P4N-' } })).id
  ctx.businessId = bizId
  partyId = (await prisma.party.create({ data: { businessId: bizId, name: 'Cust', type: 'CUSTOMER', stateCode: '33' } })).id
  supplierId = (await prisma.party.create({ data: { businessId: bizId, name: 'Supp', type: 'SUPPLIER', stateCode: '33' } })).id
})
afterAll(async () => {
  await prisma.business.deleteMany({ where: { id: bizId } })
})

describe('e-way bill number', () => {
  it('is saved on create and can be changed on edit', async () => {
    await run(() => inv.createInvoiceAction(idle, invoiceForm({ ewayBillNo: '123456789012' })))
    const i = await prisma.invoice.findFirstOrThrow({ where: { businessId: bizId } })
    expect(i.ewayBillNo).toBe('123456789012')
    await run(() => inv.updateInvoiceAction(i.id, idle, invoiceForm({ ewayBillNo: '999999999999' })))
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: i.id } })).ewayBillNo).toBe('999999999999')
  })

  it('is optional, and a malformed number is rejected without creating an invoice', async () => {
    const before = await prisma.invoice.count({ where: { businessId: bizId } })
    await run(() => inv.createInvoiceAction(idle, invoiceForm()))
    const latest = await prisma.invoice.findFirstOrThrow({ where: { businessId: bizId }, orderBy: { createdAt: 'desc' } })
    expect(latest.ewayBillNo).toBeNull()
    const bad = await inv.createInvoiceAction(idle, invoiceForm({ ewayBillNo: '12345' }))
    expect(bad.status).toBe('error')
    expect(await prisma.invoice.count({ where: { businessId: bizId } })).toBe(before + 1)
  })
})

describe('reverse charge on purchases', () => {
  it('is saved from the purchase form and can be edited', async () => {
    const form = (rc: string) => {
      const f = new FormData()
      f.set('partyId', supplierId); f.set('billNo', 'RC-9'); f.set('date', '2030-06-06'); f.set('reverseCharge', rc)
      f.set('lines', JSON.stringify([{ description: 'Goods', qty: 1, unit: 'PCS', rate: 1000, gstRatePct: 18 }]))
      return f
    }
    await run(() => pur.createPurchaseAction(idle, form('true')))
    const p = await prisma.purchase.findFirstOrThrow({ where: { businessId: bizId, billNo: 'RC-9' } })
    expect(p.reverseCharge).toBe(true)
    await run(() => pur.updatePurchaseAction(p.id, idle, form('false')))
    expect((await prisma.purchase.findUniqueOrThrow({ where: { id: p.id } })).reverseCharge).toBe(false)
  })
})
