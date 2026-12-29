import 'dotenv/config'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { prisma } from '@/lib/db'
import { lastRates } from '@/lib/last-rates'

let biz = '', other = '', a = '', b = '', fan = '', wire = '', editing = ''
let n = 0
async function sale(businessId: string, partyId: string | null, itemId: string, date: string, rate: number, extra: { status?: 'CANCELLED'; discountPct?: number; isGst?: boolean } = {}) {
  const inv = await prisma.invoice.create({
    data: {
      businessId, partyId, number: `LR-${++n}`, date: new Date(`${date}T00:00:00Z`), isGst: extra.isGst ?? true, isInterState: false, placeOfSupplyState: '33', subTotal: rate, total: rate, status: extra.status ?? 'UNPAID',
      lines: { create: { itemId, description: 'x', qty: 1, rate, discountPct: extra.discountPct ?? 0, taxableValue: rate, lineTotal: rate } },
    },
  })
  return inv.id
}
beforeAll(async () => {
  const make = async (name: string) => (await prisma.business.create({ data: { name, stateCode: '33', invoicePrefix: 'LR-', nonGstPrefix: 'LRB-' } })).id
  biz = await make('Last Rates'); other = await make('Last Rates Other')
  const party = async (name: string) => (await prisma.party.create({ data: { businessId: biz, name, type: 'CUSTOMER' } })).id
  a = await party('A'); b = await party('B')
  const item = async (name: string) => (await prisma.item.create({ data: { businessId: biz, name, salePrice: 0 } })).id
  fan = await item('Fan'); wire = await item('Wire')
  await sale(biz, a, fan, '2026-05-01', 100)
  await sale(biz, a, fan, '2026-06-01', 120, { discountPct: 5 })
  await sale(biz, a, fan, '2026-06-20', 999, { status: 'CANCELLED' })
  await sale(biz, b, fan, '2026-06-10', 130, { isGst: false })
  editing = await sale(biz, b, wire, '2026-06-11', 40)
})
afterAll(async () => { await prisma.business.deleteMany({ where: { id: { in: [biz, other] } } }) })

describe('lastRates', () => {
  it("gives the customer's latest live rate, and the latest to anyone", async () => {
    const r = await lastRates(biz, a)
    expect(r.party[fan]).toEqual({ rate: '120', discountPct: '5', date: '2026-06-01', isGst: true, unitFactor: '1' })
    expect(r.party[wire]).toBeUndefined()
    expect(r.anyone[fan]).toEqual({ rate: '130', discountPct: '0', date: '2026-06-10', isGst: false, unitFactor: '1' })
    expect(r.anyone[wire].rate).toBe('40')
  })
  it('has no customer rates for a walk-in, and leaves out the invoice being edited', async () => {
    expect((await lastRates(biz, null)).party).toEqual({})
    expect((await lastRates(biz, b, editing)).party[wire]).toBeUndefined()
  })
  it("never shows another business's rates", async () => {
    expect(await lastRates(other, a)).toEqual({ party: {}, anyone: {} })
  })
})
