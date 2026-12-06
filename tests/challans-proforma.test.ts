import 'dotenv/config'
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

vi.mock('next/cache', () => ({ revalidatePath: () => {}, revalidateTag: () => {} }))
vi.mock('next/navigation', () => ({
  redirect: () => { throw new Error('NEXT_REDIRECT') },
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
}))

const ctx = { businessId: '', lockedThrough: null as Date | null, role: 'OWNER' as 'OWNER' | 'STAFF' }
vi.mock('@/lib/tenant', () => ({
  requireBusiness: async () => ({
    userId: 'test-user', role: ctx.role,
    business: { id: ctx.businessId, name: 'DC Biz', stateCode: '33', invoicePrefix: 'DC-', nonGstPrefix: 'DCN-', lockedThrough: ctx.lockedThrough },
  }),
}))

const { prisma } = await import('@/lib/db')
const ch = await import('@/app/(app)/delivery-challans/actions')
const est = await import('@/app/(app)/estimates/actions')
const inv = await import('@/app/(app)/invoices/actions')
const items = await import('@/app/(app)/items/actions')
const parties = await import('@/app/(app)/parties/actions')
const { balanceSheet } = await import('@/lib/reports')
const { verifyLedger } = await import('@/lib/ledger')
const { documentTitle } = await import('@/lib/invoice-print')
const { estimateSchema } = await import('@/lib/schemas/estimate')

const idle = { status: 'idle' } as const
async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try { return await fn() } catch (e) { if (e instanceof Error && e.message === 'NEXT_REDIRECT') return undefined; throw e }
}
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f }
const message = (r: unknown) => (r && typeof r === 'object' && 'message' in r ? String((r as { message: string }).message) : '')

let bizId = '', otherBizId = '', custA = '', custB = '', itemX = '', otherItem = ''
const D = (day: number) => `2033-03-${String(day).padStart(2, '0')}`

const stockQty = async () => Number((await prisma.item.findUniqueOrThrow({ where: { id: itemX } })).stockQty)
const entries = () => prisma.journalEntry.count({ where: { businessId: bizId } })
const challanLines = (qty: number, id = itemX) => JSON.stringify([{ itemId: id, description: 'X', hsnCode: '8414', qty, unit: 'PCS' }])
const newChallan = async (party: string, qty: number, day = 5) => {
  await run(() => ch.createChallanAction(idle, form({ partyId: party, date: D(day), vehicleNo: 'TN 01 AB 1234', transport: 'VRL', lines: challanLines(qty) })))
  return prisma.deliveryChallan.findFirstOrThrow({ where: { businessId: bizId }, orderBy: { createdAt: 'desc' } })
}
const invLines = (qty: number) => JSON.stringify([{ itemId: itemX, description: 'X', hsnCode: '8414', qty, unit: 'PCS', rate: 200, discountPct: 0, gstRatePct: 18 }])
const billChallans = (party: string, ids: string[], qty: number, day = 10) =>
  inv.createInvoiceAction(idle, form({ partyId: party, date: D(day), placeOfSupplyState: '33', isGst: 'true', challanIds: ids.join(','), lines: invLines(qty) })).catch((e: Error) => {
    if (e.message === 'NEXT_REDIRECT') return undefined
    throw e
  })
const get = (id: string) => prisma.deliveryChallan.findUniqueOrThrow({ where: { id } })
const audits = (action: string) => prisma.auditLog.count({ where: { businessId: bizId, action } })

beforeAll(async () => {
  bizId = (await prisma.business.create({ data: { name: 'DC Biz', stateCode: '33', invoicePrefix: 'DC-', nonGstPrefix: 'DCN-' } })).id
  otherBizId = (await prisma.business.create({ data: { name: 'Other Biz', stateCode: '33' } })).id
  ctx.businessId = bizId
  await run(() => parties.createPartyAction(idle, form({ type: 'CUSTOMER', name: 'Cust A', stateCode: '33' })))
  await run(() => parties.createPartyAction(idle, form({ type: 'CUSTOMER', name: 'Cust B', stateCode: '33' })))
  const find = async (name: string) => (await prisma.party.findFirstOrThrow({ where: { businessId: bizId, name } })).id
  custA = await find('Cust A'); custB = await find('Cust B')
  await run(() => items.createItemAction(idle, form({ name: 'X', hsnCode: '8414', barcode: '', unit: 'PCS', salePrice: '200', purchasePrice: '100', gstRatePct: '18', openingStock: '100', lowStockAt: '' })))
  itemX = (await prisma.item.findFirstOrThrow({ where: { businessId: bizId, name: 'X' } })).id
  otherItem = (await prisma.item.create({ data: { businessId: otherBizId, name: 'Theirs', unit: 'PCS', salePrice: '10', gstRatePct: '18' } })).id
})
afterAll(async () => {
  await prisma.business.deleteMany({ where: { id: { in: [bizId, otherBizId] } } })
})

describe('proforma invoice', () => {
  const lines = JSON.stringify([{ itemId: '', description: 'Fan', hsnCode: '', qty: 2, unit: 'PCS', rate: 500, discountPct: 0, gstRatePct: 18 }])
  const make = (kind: string, day: number) =>
    run(() => est.createEstimateAction(idle, form({ ...(kind ? { kind } : {}), partyId: custA, date: D(day), isGst: 'true', placeOfSupplyState: '33', lines })))

  it('has its own FY series, separate from estimates, and the right title', async () => {
    const stock = await stockQty(), books = await entries()
    await make('PROFORMA', 1)
    await make('PROFORMA', 2)
    await make('', 3)
    const rows = await prisma.estimate.findMany({ where: { businessId: bizId }, orderBy: { createdAt: 'asc' } })
    expect(rows.map((r) => [r.kind, r.number.replace(/\d\d-\d\d/, 'FY')])).toEqual([
      ['PROFORMA', 'PRO/FY/0001'], ['PROFORMA', 'PRO/FY/0002'], ['ESTIMATE', rows[2].number.replace(/\d\d-\d\d/, 'FY')]])
    expect(rows[2].number).not.toMatch(/^PRO/)
    expect(await stockQty()).toBe(stock)
    expect(await entries()).toBe(books)
    expect(documentTitle('PROFORMA', true)).toBe('PROFORMA INVOICE')
    expect(documentTitle('CHALLAN', false)).toBe('DELIVERY CHALLAN')
    expect(estimateSchema.safeParse({ partyId: 'x' }).success).toBe(false)
  })

  it('converting it through ?estimate marks it accepted, once', async () => {
    const pro = await prisma.estimate.findFirstOrThrow({ where: { businessId: bizId, kind: 'PROFORMA' }, orderBy: { createdAt: 'asc' } })
    const r = await inv.createInvoiceAction(idle, form({ partyId: custA, date: D(4), placeOfSupplyState: '33', isGst: 'true', estimateId: pro.id, lines: invLines(1) })).catch((e: Error) => { if (e.message !== 'NEXT_REDIRECT') throw e })
    expect(r).toBeUndefined()
    expect((await prisma.estimate.findUniqueOrThrow({ where: { id: pro.id } })).status).toBe('ACCEPTED')
    const again = await inv.createInvoiceAction(idle, form({ partyId: custA, date: D(4), placeOfSupplyState: '33', isGst: 'true', estimateId: pro.id, lines: invLines(1) }))
    expect(message(again)).toMatch(/already converted/)
  })
})

describe('delivery challan', () => {
  let c1 = '', c2 = '', c3 = '', cB = '', base = 0

  it('takes a number but moves no stock and posts nothing', async () => {
    base = await stockQty()
    const stock = base, books = await entries()
    const c = await newChallan(custA, 5)
    c1 = c.id
    expect(c.number).toMatch(/^DC\/\d\d-\d\d\/0001$/)
    expect(c.status).toBe('OPEN')
    expect(await stockQty()).toBe(stock)
    expect(await entries()).toBe(books)
    expect(await verifyLedger(bizId)).toEqual([])
    expect(await audits('challan.create')).toBe(1)
  })

  it('rejects another business\'s item and party', async () => {
    const r = await ch.createChallanAction(idle, form({ partyId: custA, date: D(5), lines: challanLines(1, otherItem) }))
    expect(r.status).toBe('error')
    const other = await prisma.party.create({ data: { businessId: otherBizId, name: 'Foreign', type: 'CUSTOMER', stateCode: '33' } })
    const r2 = await ch.createChallanAction(idle, form({ partyId: other.id, date: D(5), lines: challanLines(1) }))
    expect(r2.status).toBe('error')
    expect(await prisma.deliveryChallan.count({ where: { businessId: bizId } })).toBe(1)
  })

  it('an open challan can be edited', async () => {
    await run(() => ch.updateChallanAction(c1, idle, form({ partyId: custA, date: D(5), vehicleNo: 'TN 02', lines: challanLines(6) })))
    const c = await prisma.deliveryChallan.findUniqueOrThrow({ where: { id: c1 }, include: { lines: true } })
    expect(c.vehicleNo).toBe('TN 02')
    expect(Number(c.lines[0].qty)).toBe(6)
  })

  it('billing it moves stock only through the invoice and marks it BILLED', async () => {
    const stock = await stockQty()
    await billChallans(custA, [c1], 6)
    const inv1 = await prisma.invoice.findFirstOrThrow({ where: { businessId: bizId, partyId: custA }, orderBy: { createdAt: 'desc' } })
    const c = await get(c1)
    expect(c.status).toBe('BILLED')
    expect(c.invoiceId).toBe(inv1.id)
    expect(c.billedAt).not.toBeNull()
    expect(await stockQty()).toBe(stock - 6)
    expect(await audits('challan.bill')).toBe(1)
    expect(await verifyLedger(bizId)).toEqual([])
  })

  it('a billed challan cannot be billed again, edited, cancelled or deleted', async () => {
    const r = await billChallans(custA, [c1], 1, 11)
    expect(message(r)).toMatch(/already billed|no longer exists/)
    expect(await stockQty()).toBe(base - 6) // nothing moved by the refused bill
    expect(message(await ch.updateChallanAction(c1, idle, form({ partyId: custA, date: D(5), lines: challanLines(1) })))).toMatch(/open/)
    await run(() => ch.cancelChallanAction(form({ challanId: c1 })))
    await run(() => ch.deleteChallanAction(form({ challanId: c1 })))
    expect((await get(c1)).status).toBe('BILLED')
  })

  it('cancelling the invoice releases the challan back to open, and stock returns', async () => {
    const invoice = await prisma.invoice.findFirstOrThrow({ where: { businessId: bizId, id: (await get(c1)).invoiceId! } })
    await run(() => inv.deleteInvoiceAction(form({ invoiceId: invoice.id })))
    const c = await get(c1)
    expect(c.status).toBe('OPEN')
    expect(c.invoiceId).toBeNull()
    expect(c.billedAt).toBeNull()
    expect(await stockQty()).toBe(base)
    expect(await verifyLedger(bizId)).toEqual([])
  })

  it('two challans of the same customer go on one invoice', async () => {
    c2 = (await newChallan(custA, 2, 6)).id
    c3 = (await newChallan(custA, 3, 7)).id
    await billChallans(custA, [c1, c2, c3], 11)
    const invoice = await prisma.invoice.findFirstOrThrow({ where: { businessId: bizId, partyId: custA }, orderBy: { createdAt: 'desc' } })
    for (const id of [c1, c2, c3]) {
      const c = await get(id)
      expect([c.status, c.invoiceId]).toEqual(['BILLED', invoice.id])
    }
    expect(await stockQty()).toBe(base - 11)
  })

  it('a challan of another customer is refused and nothing is written', async () => {
    cB = (await newChallan(custB, 1, 8)).id
    const stock = await stockQty(), invoices = await prisma.invoice.count({ where: { businessId: bizId } })
    const open = await newChallan(custA, 1, 9)
    const r = await billChallans(custA, [open.id, cB], 2)
    expect(message(r)).toMatch(/customer they were sent to/)
    expect(await prisma.invoice.count({ where: { businessId: bizId } })).toBe(invoices)
    expect(await stockQty()).toBe(stock)
    expect((await get(cB)).status).toBe('OPEN')
    expect((await get(open.id)).status).toBe('OPEN')
  })

  it('another business\'s challan id is refused', async () => {
    const foreignParty = await prisma.party.create({ data: { businessId: otherBizId, name: 'F2', type: 'CUSTOMER', stateCode: '33' } })
    const foreign = await prisma.deliveryChallan.create({ data: { businessId: otherBizId, partyId: foreignParty.id, number: 'DC/33-34/0001', date: new Date(D(5)) } })
    const r = await billChallans(custA, [foreign.id], 1)
    expect(message(r)).toMatch(/no longer exists/)
    expect((await prisma.deliveryChallan.findUniqueOrThrow({ where: { id: foreign.id } })).status).toBe('OPEN')
  })

  it('the balance sheet balances through all of it', async () => {
    for (const asOf of ['2033-03-06', '2033-03-31', '2034-01-01']) {
      const bs = await balanceSheet(bizId, new Date(`${asOf}T00:00:00Z`))
      expect(bs.balanced, asOf).toBe(true)
    }
  })

  it('the period lock refuses create, edit and cancel', async () => {
    const c = await newChallan(custA, 1, 12)
    ctx.lockedThrough = new Date('2033-03-31T00:00:00Z')
    try {
      expect(message(await ch.createChallanAction(idle, form({ partyId: custA, date: D(13), lines: challanLines(1) })))).toMatch(/locked/)
      expect(message(await ch.updateChallanAction(c.id, idle, form({ partyId: custA, date: D(12), lines: challanLines(2) })))).toMatch(/locked/)
      await run(() => ch.cancelChallanAction(form({ challanId: c.id })))
      expect((await get(c.id)).status).toBe('OPEN')
    } finally { ctx.lockedThrough = null }
  })

  it('staff can create (and edit today\'s) but cannot cancel or delete', async () => {
    ctx.role = 'STAFF'
    try {
      const before = await prisma.deliveryChallan.count({ where: { businessId: bizId } })
      const today = new Date().toISOString().slice(0, 10)
      await run(() => ch.createChallanAction(idle, form({ partyId: custA, date: today, lines: challanLines(1) })))
      expect(await prisma.deliveryChallan.count({ where: { businessId: bizId } })).toBe(before + 1)
      const old = await prisma.deliveryChallan.create({ data: { businessId: bizId, partyId: custA, number: 'DC/19-20/0001', date: new Date('2020-01-01T00:00:00Z'), lines: { create: [{ description: 'X', qty: '1', unit: 'PCS' }] } } })
      expect(message(await ch.updateChallanAction(old.id, idle, form({ partyId: custA, date: '2020-01-01', lines: challanLines(2) })))).toMatch(/Staff can only edit/)
      await run(() => ch.cancelChallanAction(form({ challanId: old.id })))
      await run(() => ch.deleteChallanAction(form({ challanId: old.id })))
      expect((await get(old.id)).status).toBe('OPEN')
    } finally { ctx.role = 'OWNER' }
  })

  it('the owner can cancel, then delete, with audit entries', async () => {
    const c = await newChallan(custB, 1, 14)
    await run(() => ch.cancelChallanAction(form({ challanId: c.id })))
    expect((await get(c.id)).status).toBe('CANCELLED')
    expect(message(await billChallans(custB, [c.id], 1))).toMatch(/already billed or is cancelled/)
    await run(() => ch.deleteChallanAction(form({ challanId: c.id })))
    expect(await prisma.deliveryChallan.findUnique({ where: { id: c.id } })).toBeNull()
    expect(await audits('challan.cancel')).toBe(1)
    expect(await audits('challan.delete')).toBe(1)
    expect(await audits('challan.update')).toBeGreaterThanOrEqual(1)
    expect(await verifyLedger(bizId)).toEqual([])
  })
})
