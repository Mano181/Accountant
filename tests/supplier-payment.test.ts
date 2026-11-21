import 'dotenv/config'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'

vi.mock('next/cache', () => ({ revalidatePath: () => {}, revalidateTag: () => {} }))

vi.mock('next/navigation', () => ({
  redirect: () => { throw new Error('NEXT_REDIRECT') },
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
}))

const tenant = { businessId: '' }
vi.mock('@/lib/tenant', () => ({
  requireBusiness: async () => ({
    userId: 'test-user',
    business: {
      id: tenant.businessId,
      name: 'Supplier Payment Biz',
      stateCode: '33',
      invoicePrefix: 'SP-',
      nonGstPrefix: 'SPB-',
      gstin: null,
      address: null,
      phone: null,
      email: null,
      logoUrl: null,
    },
  }),
}))

import { vi } from 'vitest'
const { prisma } = await import('@/lib/db')
const { createPurchaseAction, paySupplierAction } = await import('@/app/(app)/purchases/actions')

async function run(fn: () => Promise<unknown>) {
  try { await fn() } catch (e: unknown) {
    if (e instanceof Error && e.message === 'NEXT_REDIRECT') return
    throw e
  }
}

function makePurchaseForm(supplierId: string, billNo: string, amount: number) {
  const lines = JSON.stringify([{
    description: 'Goods',
    qty: 1,
    unit: 'PCS',
    rate: amount,
    gstRatePct: 0,
  }])
  const form = new FormData()
  form.set('partyId', supplierId)
  form.set('billNo', billNo)
  form.set('date', '2024-03-01')
  form.set('lines', lines)
  return form
}

function makePaymentForm(partyId: string, amount: string) {
  const form = new FormData()
  form.set('partyId', partyId)
  form.set('amount', amount)
  form.set('date', '2024-03-15')
  form.set('mode', 'CASH')
  return form
}

let bizId: string
let otherBizId: string
let supplierId: string
let otherSupplierId: string

beforeAll(async () => {
  const biz = await prisma.business.create({
    data: { name: 'Supplier Payment Biz', stateCode: '33', invoicePrefix: 'SP-', nonGstPrefix: 'SPB-' },
  })
  bizId = biz.id
  tenant.businessId = bizId

  const otherBiz = await prisma.business.create({
    data: { name: 'Other Sup Biz', stateCode: '33', invoicePrefix: 'OSP-', nonGstPrefix: 'OSPB-' },
  })
  otherBizId = otherBiz.id

  const supplier = await prisma.party.create({
    data: { businessId: bizId, name: 'Test Supplier', type: 'SUPPLIER' },
  })
  supplierId = supplier.id

  const otherSupplier = await prisma.party.create({
    data: { businessId: otherBizId, name: 'Other Supplier', type: 'SUPPLIER' },
  })
  otherSupplierId = otherSupplier.id

  // Create two bills: 1000 and 2000
  await run(() => createPurchaseAction({ status: 'idle' }, makePurchaseForm(supplierId, 'BILL-S1', 1000)))
  await run(() => createPurchaseAction({ status: 'idle' }, makePurchaseForm(supplierId, 'BILL-S2', 2000)))
})

afterAll(async () => {
  await prisma.business.deleteMany({ where: { id: { in: [bizId, otherBizId] } } })
  await prisma.$disconnect()
})

describe('Supplier payment', () => {
  it('settles oldest bill first and part-pays the next', async () => {
    const result = await paySupplierAction(
      { status: 'idle' },
      makePaymentForm(supplierId, '1500'),
    )
    expect(result.status).toBe('success')
    expect(result.status === 'success' && result.message).toContain('2 bill')

    const purchases = await prisma.purchase.findMany({
      where: { businessId: bizId, partyId: supplierId },
      orderBy: { createdAt: 'asc' },
    })
    expect(purchases[0].status).toBe('PAID')
    expect(purchases[1].status).toBe('PARTIAL')
    expect(Number(purchases[1].amountPaid)).toBe(500)
  })

  it('allows overpayment — excess stays as unallocated advance', async () => {
    // Remaining: 2000 - 500 = 1500
    // Pay 9999 — should succeed; bills capped at total, 8499 stays unallocated
    const result = await paySupplierAction(
      { status: 'idle' },
      makePaymentForm(supplierId, '9999'),
    )
    expect(result.status).toBe('success')
    // The remaining bill (partial 500/2000) should now be PAID
    const purchases = await prisma.purchase.findMany({
      where: { businessId: bizId, partyId: supplierId },
      orderBy: { createdAt: 'asc' },
    })
    expect(purchases.every((p) => p.status === 'PAID')).toBe(true)
  })

  it('rejects another business supplier', async () => {
    const result = await paySupplierAction(
      { status: 'idle' },
      makePaymentForm(otherSupplierId, '100'),
    )
    expect(result.status).toBe('error')
  })

  it('all bills settled after overpayment', async () => {
    // After the overpayment in the previous test, all bills should be PAID
    const purchases = await prisma.purchase.findMany({
      where: { businessId: bizId, partyId: supplierId },
    })
    expect(purchases.every((p) => p.status === 'PAID')).toBe(true)
  })
})
