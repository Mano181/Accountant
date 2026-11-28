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
      id: tenant.businessId, name: 'Guards Biz', stateCode: '33',
      invoicePrefix: 'G-', nonGstPrefix: 'GN-',
      gstin: null, address: null, phone: null, email: null, logoUrl: null,
    },
  }),
}))

const { prisma } = await import('@/lib/db')
const inv = await import('@/app/(app)/invoices/actions')
const cn = await import('@/app/(app)/credit-notes/actions')
const pur = await import('@/app/(app)/purchases/actions')

const idle = { status: 'idle' } as const
async function run(fn: () => Promise<unknown>) {
  try { await fn() } catch (e) { if (!(e instanceof Error) || e.message !== 'NEXT_REDIRECT') throw e }
}

let bizId = '', custA = '', custB = '', supplier = '', itemId = ''

function invoiceForm(partyId: string) {
  const f = new FormData()
  f.set('partyId', partyId); f.set('date', '2024-01-15'); f.set('placeOfSupplyState', '33'); f.set('isGst', 'false')
  f.set('lines', JSON.stringify([{ itemId, description: 'Thing', qty: 1, unit: 'PCS', rate: 1000, discountPct: 0, gstRatePct: 0 }]))
  return f
}
function purchaseForm(billNo: string, qty = 1, partyId = supplier) {
  const f = new FormData()
  f.set('partyId', partyId); f.set('billNo', billNo); f.set('date', '2024-02-01')
  f.set('lines', JSON.stringify([{ description: 'Goods', qty, unit: 'PCS', rate: 100, gstRatePct: 0 }]))
  return f
}

beforeAll(async () => {
  bizId = (await prisma.business.create({ data: { name: 'Guards Biz', stateCode: '33', invoicePrefix: 'G-', nonGstPrefix: 'GN-' } })).id
  tenant.businessId = bizId
  custA = (await prisma.party.create({ data: { businessId: bizId, name: 'A', type: 'CUSTOMER', stateCode: '33' } })).id
  custB = (await prisma.party.create({ data: { businessId: bizId, name: 'B', type: 'CUSTOMER', stateCode: '33' } })).id
  supplier = (await prisma.party.create({ data: { businessId: bizId, name: 'S', type: 'SUPPLIER', stateCode: '33' } })).id
  itemId = (await prisma.item.create({ data: { businessId: bizId, name: 'Thing', unit: 'PCS', salePrice: '1000', stockQty: '50' } })).id
})

afterAll(async () => {
  await prisma.business.deleteMany({ where: { id: bizId } })
})

describe('applying a credit note', () => {
  it('rejects another customer’s invoice and amounts above the invoice due; accepts a valid one', async () => {
    await run(() => inv.createInvoiceAction(idle, invoiceForm(custA)))
    const invoice = await prisma.invoice.findFirstOrThrow({ where: { businessId: bizId, partyId: custA } })
    const mk = async (partyId: string, amount: number) => {
      const f = new FormData()
      f.set('partyId', partyId); f.set('date', '2024-01-20'); f.set('placeOfSupplyState', '33'); f.set('isGst', 'false')
      f.set('lines', JSON.stringify([{ description: 'Return', qty: 1, unit: 'PCS', rate: amount, gstRatePct: 0 }]))
      await run(() => cn.createCreditNoteAction(idle, f))
      return prisma.creditNote.findFirstOrThrow({ where: { businessId: bizId, partyId }, orderBy: { createdAt: 'desc' } })
    }
    const apply = (noteId: string, invoiceId: string, amount: string) => {
      const f = new FormData()
      f.set('creditNoteId', noteId); f.set(`alloc_${invoiceId}`, amount)
      return cn.applyCreditNoteAction(idle, f)
    }

    const noteB = await mk(custB, 500)
    expect((await apply(noteB.id, invoice.id, '100')).status).toBe('error') // A's invoice, B's note

    const noteA = await mk(custA, 5000)
    expect((await apply(noteA.id, invoice.id, '2000')).status).toBe('error') // more than the 1000 due
    expect((await prisma.creditNoteAllocation.count({ where: { creditNoteId: noteA.id } }))).toBe(0)

    expect((await apply(noteA.id, invoice.id, '400')).status).toBe('success')
    const after = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } })
    expect(Number(after.amountPaid)).toBe(400)
  })
})

describe('editing a purchase', () => {
  it('cannot edit a cancelled bill', async () => {
    await run(() => pur.createPurchaseAction(idle, purchaseForm('P-1')))
    const p = await prisma.purchase.findFirstOrThrow({ where: { businessId: bizId, billNo: 'P-1' } })
    const f = new FormData(); f.set('purchaseId', p.id)
    await run(() => pur.deletePurchaseAction(f))
    expect((await pur.updatePurchaseAction(p.id, idle, purchaseForm('P-1', 2))).status).toBe('error')
  })

  it('with a payment: cannot change supplier or drop the total below what was paid', async () => {
    await run(() => pur.createPurchaseAction(idle, purchaseForm('P-2', 10))) // ₹1000
    const p = await prisma.purchase.findFirstOrThrow({ where: { businessId: bizId, billNo: 'P-2' } })
    const pay = new FormData()
    pay.set('purchaseId', p.id); pay.set('amount', '800'); pay.set('date', '2024-02-02'); pay.set('mode', 'CASH')
    expect((await pur.recordPurchasePaymentAction(idle, pay)).status).toBe('success')

    const other = (await prisma.party.create({ data: { businessId: bizId, name: 'S2', type: 'SUPPLIER', stateCode: '33' } })).id
    expect((await pur.updatePurchaseAction(p.id, idle, purchaseForm('P-2', 10, other))).status).toBe('error')
    expect((await pur.updatePurchaseAction(p.id, idle, purchaseForm('P-2', 5))).status).toBe('error') // ₹500 < ₹800
  })
})
