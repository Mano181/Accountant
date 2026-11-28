import 'dotenv/config'
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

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
      id: tenant.businessId, name: 'Walk-in Biz', stateCode: '33',
      invoicePrefix: 'W-', nonGstPrefix: 'WN-',
      gstin: null, address: null, phone: null, email: null, logoUrl: null,
    },
  }),
}))

const { prisma } = await import('@/lib/db')
const { createInvoiceAction, recordPaymentAction, deleteInvoiceAction } = await import('@/app/(app)/invoices/actions')

let bizId = ''
let itemId = ''

beforeAll(async () => {
  bizId = (await prisma.business.create({ data: { name: 'Walk-in Biz', stateCode: '33', invoicePrefix: 'W-', nonGstPrefix: 'WN-' } })).id
  tenant.businessId = bizId
  itemId = (await prisma.item.create({ data: { businessId: bizId, name: 'Fan', unit: 'PCS', salePrice: '1000', stockQty: '10' } })).id
})

afterAll(async () => {
  await prisma.business.deleteMany({ where: { id: bizId } })
})

describe('walk-in invoice payment', () => {
  it('can be paid in two instalments, ending PAID', async () => {
    const form = new FormData()
    form.set('partyId', '')
    form.set('date', '2024-01-15')
    form.set('placeOfSupplyState', '33')
    form.set('isGst', 'false')
    form.set('lines', JSON.stringify([{ itemId, description: 'Fan', qty: 1, unit: 'PCS', rate: 1000, discountPct: 0, gstRatePct: 0 }]))
    try { await createInvoiceAction({ status: 'idle' }, form) } catch (e) {
      if (!(e instanceof Error) || e.message !== 'NEXT_REDIRECT') throw e
    }
    const inv = await prisma.invoice.findFirstOrThrow({ where: { businessId: bizId } })
    expect(inv.partyId).toBeNull()
    expect(inv.status).toBe('UNPAID')

    const pay = (amount: string) => {
      const f = new FormData()
      f.set('invoiceId', inv.id)
      f.set('amount', amount)
      f.set('date', '2024-01-16')
      f.set('mode', 'UPI')
      return recordPaymentAction({ status: 'idle' }, f)
    }
    expect((await pay('400')).status).toBe('success')
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } })).status).toBe('PARTIAL')
    expect((await pay('600')).status).toBe('success')
    const after = await prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } })
    expect(after.status).toBe('PAID')
    expect(after.amountPaid.toString()).toBe('1000')
    expect(await prisma.payment.count({ where: { businessId: bizId, partyId: null } })).toBe(2)
  })

  it('a paid walk-in invoice cannot be cancelled (no customer account to hold the money)', async () => {
    const inv = await prisma.invoice.findFirstOrThrow({ where: { businessId: bizId, partyId: null } })
    const f = new FormData(); f.set('invoiceId', inv.id)
    try { await deleteInvoiceAction(f) } catch { /* redirect */ }
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } })).status).toBe('PAID')
  })
})
