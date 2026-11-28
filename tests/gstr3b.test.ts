import 'dotenv/config'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { prisma } from '@/lib/db'
import { computeGstr3b } from '@/lib/gstr3b'

let bizId = ''
let regSupplier = '', unregSupplier = ''
const date = new Date('2031-08-10T00:00:00Z')

async function bill(partyId: string, billNo: string, o: { taxable: number; rcm?: boolean; status?: 'UNPAID' | 'CANCELLED' }) {
  const half = o.taxable * 0.09
  return prisma.purchase.create({ data: {
    businessId: bizId, partyId, billNo, date, isInterState: false, reverseCharge: o.rcm ?? false,
    subTotal: String(o.taxable), cgstAmt: String(half), sgstAmt: String(half), igstAmt: '0',
    total: String(o.taxable + 2 * half), amountPaid: '0', status: o.status ?? 'UNPAID' } })
}

beforeAll(async () => {
  bizId = (await prisma.business.create({ data: { name: 'G3 Biz', stateCode: '33', invoicePrefix: 'G3-', nonGstPrefix: 'G3N-' } })).id
  regSupplier = (await prisma.party.create({ data: { businessId: bizId, name: 'Registered', type: 'SUPPLIER', gstin: '27AAPFU0939F1ZV' } })).id
  unregSupplier = (await prisma.party.create({ data: { businessId: bizId, name: 'Unregistered', type: 'SUPPLIER' } })).id
})
afterAll(async () => {
  await prisma.business.deleteMany({ where: { id: bizId } })
})

describe('GSTR-3B input credit', () => {
  it('claims credit only on bills from registered suppliers', async () => {
    await bill(regSupplier, 'R-1', { taxable: 1000 })
    await bill(unregSupplier, 'U-1', { taxable: 500 })
    const g = await computeGstr3b(bizId, 2031, 8)
    expect(g.itcPurchases.taxableValue.toNumber()).toBe(1000)
    expect(g.itcPurchases.cgst.toNumber()).toBe(90)
    expect(g.purchasesNotClaimed.taxableValue.toNumber()).toBe(500)
    expect(g.netItc.cgst.toNumber()).toBe(90) // the unregistered bill adds nothing
  })

  it('reverse charge: reported in 3.1(d) and claimed as 4A(3), whoever the supplier is', async () => {
    await bill(unregSupplier, 'RC-1', { taxable: 2000, rcm: true })
    const g = await computeGstr3b(bizId, 2031, 8)
    expect(g.rcmInward.taxableValue.toNumber()).toBe(2000)
    expect(g.rcmInward.cgst.toNumber()).toBe(180)
    expect(g.itcReverseCharge.sgst.toNumber()).toBe(180)
    // 4A(5) is unchanged and the reverse-charge credit is added to the net credit
    expect(g.itcPurchases.taxableValue.toNumber()).toBe(1000)
    expect(g.netItc.cgst.toNumber()).toBe(90 + 180)
    // a reverse-charge bill is not also counted as "not claimed"
    expect(g.purchasesNotClaimed.taxableValue.toNumber()).toBe(500)
  })

  it('cancelled bills count nowhere', async () => {
    await bill(regSupplier, 'R-X', { taxable: 9000, status: 'CANCELLED' })
    const g = await computeGstr3b(bizId, 2031, 8)
    expect(g.itcPurchases.taxableValue.toNumber()).toBe(1000)
  })

  it('GST on expenses counts as input credit; a GST payment does not', async () => {
    const account = await prisma.moneyAccount.create({ data: { businessId: bizId, name: 'Cash', type: 'CASH' } })
    const day = new Date('2031-08-12T00:00:00Z')
    await prisma.expense.create({ data: { businessId: bizId, date: day, category: 'Rent', amount: '1180', gstAmt: '180', mode: 'CASH', accountId: account.id } })
    await prisma.expense.create({ data: { businessId: bizId, date: day, category: 'GST payment', amount: '500', gstAmt: '0', mode: 'CASH', accountId: account.id } })
    await prisma.expense.create({ data: { businessId: bizId, date: day, category: 'Transport', amount: '300', mode: 'CASH', accountId: account.id } })
    const g = await computeGstr3b(bizId, 2031, 8)
    expect(g.itcExpenses.taxableValue.toNumber()).toBe(1000)
    expect(g.itcExpenses.cgst.toNumber()).toBe(90)
    expect(g.itcExpenses.sgst.toNumber()).toBe(90)
    // net credit: 90 (registered supplier) + 180 (reverse charge) + 90 (expenses), in CGST
    expect(g.netItc.cgst.toNumber()).toBe(90 + 180 + 90)
  })
})
