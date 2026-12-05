import 'dotenv/config'
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

vi.mock('next/cache', () => ({ revalidatePath: () => {}, revalidateTag: () => {} }))
const redirects: string[] = []
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { redirects.push(url); throw new Error('NEXT_REDIRECT') },
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
}))

const ctx = { businessId: '' }
vi.mock('@/lib/tenant', () => ({
  requireBusiness: async () => ({
    userId: 'test-user', role: 'OWNER',
    business: { id: ctx.businessId, name: 'Bulk Biz', stateCode: '33', invoicePrefix: 'BK-', nonGstPrefix: 'BKN-', lockedThrough: null },
  }),
}))

const { prisma } = await import('@/lib/db')
const pur = await import('@/app/(app)/purchases/actions')
const { verifyLedger } = await import('@/lib/ledger')
const { accountBalances } = await import('@/lib/accounts')

const idle = { status: 'idle' } as const
async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try { return await fn() } catch (e) { if (e instanceof Error && e.message === 'NEXT_REDIRECT') return undefined; throw e }
}
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f }
const bulk = (...ids: string[]) => { const f = new FormData(); for (const id of ids) f.append('ids', id); return f }

let bizId = '', otherBizId = '', supp = '', itemId = '', otherBill = ''
const purLines = (qty: number, rate: number) => JSON.stringify([{ itemId, description: 'Widget', hsnCode: '8414', qty, unit: 'PCS', rate, gstRatePct: 0 }])
const bill = async (billNo: string, extra: Record<string, string> = {}) => {
  await run(() => pur.createPurchaseAction(idle, form({ partyId: supp, billNo, date: '2031-06-01', lines: purLines(2, 500), ...extra })))
  return prisma.purchase.findFirstOrThrow({ where: { businessId: bizId, billNo } })
}

beforeAll(async () => {
  bizId = (await prisma.business.create({ data: { name: 'Bulk Biz', stateCode: '33', invoicePrefix: 'BK-', nonGstPrefix: 'BKN-' } })).id
  otherBizId = (await prisma.business.create({ data: { name: 'Other Biz', stateCode: '33' } })).id
  ctx.businessId = bizId
  supp = (await prisma.party.create({ data: { businessId: bizId, name: 'Bulk Supp', type: 'SUPPLIER', stateCode: '33' } })).id
  itemId = (await prisma.item.create({ data: { businessId: bizId, name: 'Widget', unit: 'PCS', salePrice: '1000', stockQty: '0' } })).id
  const otherSupp = await prisma.party.create({ data: { businessId: otherBizId, name: 'Other Supp', type: 'SUPPLIER', stateCode: '33' } })
  otherBill = (await prisma.purchase.create({
    data: { businessId: otherBizId, partyId: otherSupp.id, billNo: 'X-1', date: new Date('2031-06-01'), subTotal: '100', total: '100', status: 'UNPAID', isInterState: false },
  })).id
})
afterAll(async () => { await prisma.business.deleteMany({ where: { id: { in: [bizId, otherBizId] } } }) })

describe('bulk mark purchases paid (cash)', () => {
  it('pays each ticked bill in full, oldest allocation per bill, ledger sound', async () => {
    const a = await bill('BK-1')
    const b = await bill('BK-2', { paidNow: '1', paidAmount: '300', paidMode: 'BANK' }) // partial
    const cashBefore = (await accountBalances(bizId)).cash.toNumber()
    await run(() => pur.bulkMarkPurchasesPaidAction(bulk(a.id, b.id)))
    expect(redirects.at(-1)).toBe('/purchases?success=purchases-marked-paid')

    for (const id of [a.id, b.id]) {
      const p = await prisma.purchase.findUniqueOrThrow({ where: { id } })
      expect(p.status).toBe('PAID')
      expect(Number(p.amountPaid)).toBe(Number(p.total))
    }
    expect(await prisma.purchasePaymentAllocation.count({ where: { purchaseId: a.id } })).toBe(1)
    expect(await prisma.purchasePaymentAllocation.count({ where: { purchaseId: b.id } })).toBe(2)
    // cash went out for the full bill A (1000) and the remaining 700 of bill B
    expect((await accountBalances(bizId)).cash.toNumber()).toBe(cashBefore - 1700)
    expect(await verifyLedger(bizId)).toEqual([])
    expect(await prisma.auditLog.count({ where: { businessId: bizId, action: 'payment.bulk', entity: 'Purchase' } })).toBe(1)
  })

  it('skips settled and cancelled bills and other businesses\' bills', async () => {
    const paid = await bill('BK-3', { paidNow: '1', paidMode: 'CASH' })
    const cancelled = await bill('BK-4')
    await run(() => pur.deletePurchaseAction(form({ purchaseId: cancelled.id })))
    const before = await prisma.purchasePayment.count({ where: { businessId: bizId } })
    await run(() => pur.bulkMarkPurchasesPaidAction(bulk(paid.id, cancelled.id, otherBill)))
    expect(await prisma.purchasePayment.count({ where: { businessId: bizId } })).toBe(before)
    expect((await prisma.purchase.findUniqueOrThrow({ where: { id: cancelled.id } })).status).toBe('CANCELLED')
    const other = await prisma.purchase.findUniqueOrThrow({ where: { id: otherBill } })
    expect(other.status).toBe('UNPAID')
    expect(await prisma.purchasePayment.count({ where: { businessId: otherBizId } })).toBe(0)
    expect(await verifyLedger(bizId)).toEqual([])
  })
})
