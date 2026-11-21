import 'dotenv/config'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'

vi.mock('next/cache', () => ({ revalidatePath: () => {}, revalidateTag: () => {} }))

const redirects: string[] = []
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { redirects.push(url); throw new Error('NEXT_REDIRECT') },
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
}))

const tenant = { businessId: '' }
vi.mock('@/lib/tenant', () => ({
  requireBusiness: async () => ({
    userId: 'test-user',
    business: {
      id: tenant.businessId,
      name: 'Payment Test Biz',
      stateCode: '33',
      invoicePrefix: 'PP-',
      nonGstPrefix: 'PPB-',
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
const { createInvoiceAction } = await import('@/app/(app)/invoices/actions')
const { receivePartyPaymentAction } = await import('@/app/(app)/invoices/actions')
const { partyStatement, partyOutstanding } = await import('@/lib/balances')

async function run(fn: () => Promise<unknown>) {
  try { await fn() } catch (e: unknown) {
    if (e instanceof Error && e.message === 'NEXT_REDIRECT') return
    throw e
  }
}

function makeInvoiceForm(partyId: string, amount: number) {
  const lines = JSON.stringify([{
    description: 'Item',
    qty: 1,
    unit: 'PCS',
    rate: amount,
    discountPct: 0,
    gstRatePct: 0,
  }])
  const form = new FormData()
  form.set('partyId', partyId)
  form.set('date', '2024-01-10')
  form.set('placeOfSupplyState', '33')
  form.set('isGst', 'false') // avoid GST complexity for payment tests
  form.set('lines', lines)
  return form
}

function makePaymentForm(partyId: string, amount: string) {
  const form = new FormData()
  form.set('partyId', partyId)
  form.set('amount', amount)
  form.set('date', '2024-01-15')
  form.set('mode', 'CASH')
  return form
}

let bizId: string
let otherBizId: string
let partyId: string
let otherPartyId: string

beforeAll(async () => {
  const biz = await prisma.business.create({
    data: { name: 'Party Payment Biz', stateCode: '33', invoicePrefix: 'PP-', nonGstPrefix: 'PPB-' },
  })
  bizId = biz.id
  tenant.businessId = bizId

  const otherBiz = await prisma.business.create({
    data: { name: 'Other Biz 2', stateCode: '33', invoicePrefix: 'OPP-', nonGstPrefix: 'OPPB-' },
  })
  otherBizId = otherBiz.id

  const party = await prisma.party.create({
    data: { businessId: bizId, name: 'Test Customer', type: 'CUSTOMER', openingBalance: '0' },
  })
  partyId = party.id

  const otherParty = await prisma.party.create({
    data: { businessId: otherBizId, name: 'Other Customer', type: 'CUSTOMER' },
  })
  otherPartyId = otherParty.id

  // Create two invoices: 1000 and 2000
  await run(() => createInvoiceAction({ status: 'idle' }, makeInvoiceForm(partyId, 1000)))
  await run(() => createInvoiceAction({ status: 'idle' }, makeInvoiceForm(partyId, 2000)))
})

afterAll(async () => {
  await prisma.business.deleteMany({ where: { id: { in: [bizId, otherBizId] } } })
  await prisma.$disconnect()
})

describe('Party payment', () => {
  it('settles oldest invoice first and part-pays the next', async () => {
    const result = await receivePartyPaymentAction(
      { status: 'idle' },
      makePaymentForm(partyId, '1500'),
    )
    expect(result.status).toBe('success')
    expect(result.status === 'success' && result.message).toContain('2 invoice')

    const invoices = await prisma.invoice.findMany({
      where: { businessId: bizId, partyId },
      orderBy: { createdAt: 'asc' },
    })
    expect(invoices[0].status).toBe('PAID')
    expect(invoices[1].status).toBe('PARTIAL')
    expect(Number(invoices[1].amountPaid)).toBe(500)
  })

  it('allows overpayment — excess stays as unallocated advance', async () => {
    // Remaining due: 2000 - 500 = 1500
    // Pay 9999 — should succeed; invoices capped at total, 8499 stays unallocated
    const result = await receivePartyPaymentAction(
      { status: 'idle' },
      makePaymentForm(partyId, '9999'),
    )
    expect(result.status).toBe('success')
    // The remaining invoice (partial 500/2000) should now be PAID
    const invoices = await prisma.invoice.findMany({
      where: { businessId: bizId, partyId },
      orderBy: { createdAt: 'asc' },
    })
    expect(invoices.every((i) => i.status === 'PAID')).toBe(true)
  })

  it('party balance and statement stay in step', async () => {
    const outstanding = await partyOutstanding(bizId)
    const statement = await partyStatement(bizId, partyId)
    expect(statement.closing.toFixed(2)).toBe(outstanding.get(partyId)?.toFixed(2))
  })

  it('all invoices settled after overpayment', async () => {
    // After the overpayment in the previous test, all invoices should be PAID
    const invoices = await prisma.invoice.findMany({
      where: { businessId: bizId, partyId },
    })
    expect(invoices.every((i) => i.status === 'PAID')).toBe(true)
  })

  it('rejects another business customer', async () => {
    const result = await receivePartyPaymentAction(
      { status: 'idle' },
      makePaymentForm(otherPartyId, '100'),
    )
    expect(result.status).toBe('error')
  })

  it('rejects a non-positive amount', async () => {
    const form = makePaymentForm(partyId, '0')
    const result = await receivePartyPaymentAction({ status: 'idle' }, form)
    expect(result.status).toBe('error')
  })
})
