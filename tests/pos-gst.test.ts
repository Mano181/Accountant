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
    business: { id: ctx.businessId, name: 'POS Biz', stateCode: '33', invoicePrefix: 'PG-', nonGstPrefix: 'PGN-', lockedThrough: null },
  }),
}))

const { prisma } = await import('@/lib/db')
const pos = await import('@/app/(pos)/pos/actions')

let bizId = '', itemId = ''
const sale = (isGst: boolean) =>
  pos.completePOSSaleAction({
    placeOfSupplyState: '33',
    isGst,
    lines: [{ itemId, description: 'Fan', qty: 1, unit: 'PCS', rate: 1000, discountPct: 0, gstRatePct: 18 }],
    tenders: [{ mode: 'CASH', amount: 2000 }],
  })

beforeAll(async () => {
  bizId = (await prisma.business.create({ data: { name: 'POS Biz', stateCode: '33', invoicePrefix: 'PG-', nonGstPrefix: 'PGN-' } })).id
  ctx.businessId = bizId
  itemId = (await prisma.item.create({ data: { businessId: bizId, name: 'Fan', salePrice: '1000', gstRatePct: '18', stockQty: '10' } })).id
})
afterAll(async () => {
  await prisma.business.deleteMany({ where: { id: bizId } })
})

describe('POS GST option', () => {
  it('a GST sale charges tax and uses the GST series', async () => {
    const r = await sale(true)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const inv = await prisma.invoice.findUniqueOrThrow({ where: { id: r.invoiceId } })
    expect(inv.isGst).toBe(true)
    expect(inv.number).toMatch(/^PG\//)
    expect(Number(inv.cgstAmt) + Number(inv.sgstAmt)).toBe(180)
    expect(Number(inv.total)).toBe(1180)
  })

  it('a non-GST sale charges no tax, even for an item with a GST rate, and uses its own series', async () => {
    const r = await sale(false)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const inv = await prisma.invoice.findUniqueOrThrow({ where: { id: r.invoiceId }, include: { lines: true } })
    expect(inv.isGst).toBe(false)
    expect(inv.number).toMatch(/^PGN\//)
    expect(Number(inv.cgstAmt) + Number(inv.sgstAmt) + Number(inv.igstAmt)).toBe(0)
    expect(Number(inv.total)).toBe(1000)
    expect(Number(inv.lines[0].gstRatePct)).toBe(0)
    // Paid in full with only the bill total recorded; the change is not a payment
    const paid = await prisma.paymentAllocation.aggregate({ where: { invoiceId: inv.id }, _sum: { amount: true } })
    expect(Number(paid._sum.amount)).toBe(1000)
  })
})
