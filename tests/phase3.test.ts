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
    business: { id: ctx.businessId, name: 'P3 Biz', stateCode: '33', lockedThrough: null },
  }),
}))

const { prisma } = await import('@/lib/db')
const parties = await import('@/app/(app)/parties/actions')

let bizId = '', otherBizId = ''
beforeAll(async () => {
  bizId = (await prisma.business.create({ data: { name: 'P3 Biz', stateCode: '33', invoicePrefix: 'P3-', nonGstPrefix: 'P3N-' } })).id
  otherBizId = (await prisma.business.create({ data: { name: 'P3 Other', stateCode: '27', invoicePrefix: 'PO-', nonGstPrefix: 'PON-' } })).id
  ctx.businessId = bizId
})
afterAll(async () => {
  await prisma.business.deleteMany({ where: { id: { in: [bizId, otherBizId] } } })
})

describe('quick-create party (used by the party picker)', () => {
  it('creates a customer with just a name and phone, in this business only', async () => {
    const r = await parties.quickCreatePartyAction({ name: 'Ravi Traders', phone: '98765 43210', type: 'CUSTOMER' })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const row = await prisma.party.findUniqueOrThrow({ where: { id: r.party.id } })
    expect(row).toMatchObject({ businessId: bizId, type: 'CUSTOMER', name: 'Ravi Traders' })
    expect(Number(row.openingBalance)).toBe(0)
    expect(await prisma.auditLog.count({ where: { businessId: bizId, action: 'party.create', entityId: r.party.id } })).toBe(1)
  })

  it('creates a supplier', async () => {
    const r = await parties.quickCreatePartyAction({ name: 'Metro Wholesale', type: 'SUPPLIER' })
    expect(r.ok && r.party.id).toBeTruthy()
    if (r.ok) expect((await prisma.party.findUniqueOrThrow({ where: { id: r.party.id } })).type).toBe('SUPPLIER')
  })

  it('rejects a blank name and a bad phone, writing nothing', async () => {
    const before = await prisma.party.count({ where: { businessId: bizId } })
    expect((await parties.quickCreatePartyAction({ name: '   ', type: 'CUSTOMER' })).ok).toBe(false)
    expect((await parties.quickCreatePartyAction({ name: 'X', phone: 'abc', type: 'CUSTOMER' })).ok).toBe(false)
    expect(await prisma.party.count({ where: { businessId: bizId } })).toBe(before)
  })
})
