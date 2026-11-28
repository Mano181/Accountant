import 'dotenv/config'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import Decimal from 'decimal.js'

vi.mock('next/cache', () => ({ revalidatePath: () => {}, revalidateTag: () => {} }))

const redirects: string[] = []
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { redirects.push(url); throw new Error('NEXT_REDIRECT') },
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
}))

const tenant = { businessId: '', otherBusinessId: '' }
vi.mock('@/lib/tenant', () => ({
  requireBusiness: async () => ({
    userId: 'test-user',
    business: {
      id: tenant.businessId,
      name: 'Test Biz',
      stateCode: '33',
      invoicePrefix: 'INV-',
      nonGstPrefix: 'BOS-',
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
const { createInvoiceAction, recordPaymentAction, deleteInvoiceAction } = await import('@/app/(app)/invoices/actions')
const { partyStatement, partyOutstanding } = await import('@/lib/balances')

async function run(fn: () => Promise<unknown>) {
  try { await fn() } catch (e: unknown) {
    if (e instanceof Error && e.message === 'NEXT_REDIRECT') return
    throw e
  }
}

function makeInvoiceForm(partyId: string, itemId: string, extra: Record<string, string> = {}) {
  const lines = JSON.stringify([{
    itemId,
    description: 'Test item',
    hsnCode: '8414',
    qty: 2,
    unit: 'PCS',
    rate: 1000,
    discountPct: 0,
    gstRatePct: 18,
  }])
  const form = new FormData()
  form.set('partyId', partyId)
  form.set('date', '2024-01-15')
  form.set('placeOfSupplyState', '33')
  form.set('isGst', 'true')
  form.set('lines', lines)
  for (const [k, v] of Object.entries(extra)) form.set(k, v)
  return form
}

let bizId: string
let otherBizId: string
let partyId: string
let otherPartyId: string
let itemId: string
let otherItemId: string

beforeAll(async () => {
  const biz = await prisma.business.create({
    data: {
      name: 'Invoice Test Biz',
      stateCode: '33',
      invoicePrefix: 'T-',
      nonGstPrefix: 'TN-',
    },
  })
  bizId = biz.id
  tenant.businessId = bizId

  const otherBiz = await prisma.business.create({
    data: { name: 'Other Biz', stateCode: '27', invoicePrefix: 'O-', nonGstPrefix: 'ON-' },
  })
  otherBizId = otherBiz.id

  const party = await prisma.party.create({
    data: { businessId: bizId, name: 'Test Customer', type: 'CUSTOMER', stateCode: '33', openingBalance: '500' },
  })
  partyId = party.id

  const otherParty = await prisma.party.create({
    data: { businessId: otherBizId, name: 'Other Customer', type: 'CUSTOMER' },
  })
  otherPartyId = otherParty.id

  const item = await prisma.item.create({
    data: { businessId: bizId, name: 'Fan', hsnCode: '8414', unit: 'PCS', salePrice: '1000', gstRatePct: '18', stockQty: '10' },
  })
  itemId = item.id

  const otherItem = await prisma.item.create({
    data: { businessId: otherBizId, name: 'Other item', unit: 'PCS', salePrice: '500', stockQty: '5' },
  })
  otherItemId = otherItem.id
})

afterAll(async () => {
  await prisma.business.deleteMany({ where: { id: { in: [bizId, otherBizId] } } })
  await prisma.$disconnect()
})

describe('Invoice flow - intra-state', () => {
  let invoiceId: string

  it('creates an invoice with CGST/SGST split', async () => {
    await run(() => createInvoiceAction({ status: 'idle' }, makeInvoiceForm(partyId, itemId)))
    const inv = await prisma.invoice.findFirst({ where: { businessId: bizId }, orderBy: { createdAt: 'desc' } })
    expect(inv).toBeTruthy()
    invoiceId = inv!.id
    expect(Number(inv!.cgstAmt)).toBeGreaterThan(0)
    expect(Number(inv!.sgstAmt)).toBeGreaterThan(0)
    expect(Number(inv!.igstAmt)).toBe(0)
    // 2 * 1000 * 18% = 360 tax, 9% each = 180
    expect(Number(inv!.cgstAmt)).toBe(180)
    expect(Number(inv!.sgstAmt)).toBe(180)
    expect(Number(inv!.total)).toBe(2360)
  })

  it('uses number prefix with advancing counter', async () => {
    const inv = await prisma.invoice.findFirst({ where: { businessId: bizId }, orderBy: { createdAt: 'desc' } })
    // Financial-year series: prefix / FY of the invoice date (2024-01-15 is FY 23-24) / sequence
    expect(inv!.number).toMatch(/^T\/23-24\/\d{4}$/)
  })

  it('decrements stock and writes ledger row', async () => {
    const item = await prisma.item.findUnique({ where: { id: itemId } })
    expect(Number(item!.stockQty)).toBe(8) // 10 - 2

    const ledger = await prisma.stockLedger.findFirst({
      where: { itemId, businessId: bizId, reason: 'SALE' },
    })
    expect(ledger).toBeTruthy()
    expect(Number(ledger!.qtyDelta)).toBe(-2)
  })

  it('partial payment moves status to PARTIAL', async () => {
    const form = new FormData()
    form.set('invoiceId', invoiceId)
    form.set('amount', '1000')
    form.set('date', '2024-01-16')
    form.set('mode', 'CASH')
    const result = await recordPaymentAction({ status: 'idle' }, form)
    expect(result.status).toBe('success')
    const inv = await prisma.invoice.findUnique({ where: { id: invoiceId } })
    expect(inv!.status).toBe('PARTIAL')
  })

  it('allows overpayment — excess stays as unallocated advance', async () => {
    // Invoice total = 2360, already paid 1000, remaining = 1360
    // Pay 9999 — should succeed; invoice capped at PAID, 8639 stays unallocated
    const form = new FormData()
    form.set('invoiceId', invoiceId)
    form.set('amount', '9999')
    form.set('date', '2024-01-16')
    form.set('mode', 'CASH')
    const result = await recordPaymentAction({ status: 'idle' }, form)
    expect(result.status).toBe('success')
    const updated = await prisma.invoice.findUnique({ where: { id: invoiceId } })
    // Invoice is now fully paid (capped at total)
    expect(updated!.status).toBe('PAID')
    expect(Number(updated!.amountPaid)).toBe(2360)
    // The PaymentAllocation should only have allocated the remaining due (1360), not 9999
    const allocations = await prisma.paymentAllocation.findMany({
      where: { invoiceId },
      orderBy: { amount: 'desc' },
    })
    const lastAlloc = allocations[0]
    expect(Number(lastAlloc.amount)).toBe(1360)
  })

  it('invoice is already settled after overpayment', async () => {
    // Verify the invoice settled in the previous test is PAID and no more can be recorded
    const inv = await prisma.invoice.findUnique({ where: { id: invoiceId } })
    expect(inv!.status).toBe('PAID')
    expect(Number(inv!.amountPaid)).toBe(2360)
  })

  it('rejects further payment on settled invoice', async () => {
    const form = new FormData()
    form.set('invoiceId', invoiceId)
    form.set('amount', '1')
    form.set('date', '2024-01-18')
    form.set('mode', 'CASH')
    const result = await recordPaymentAction({ status: 'idle' }, form)
    expect(result.status).toBe('error')
    expect(result.status === 'error' && result.message).toContain('already settled')
  })

  it('can cancel an invoice with payments — payments are released, record is kept', async () => {
    redirects.length = 0
    const form = new FormData()
    form.set('invoiceId', invoiceId)
    await run(() => deleteInvoiceAction(form))
    expect(redirects.some((r) => r.startsWith('/invoices'))).toBe(true)
    // Soft cancel: the invoice stays for audit, with its allocations released
    const cancelled = await prisma.invoice.findUnique({ where: { id: invoiceId } })
    expect(cancelled!.status).toBe('CANCELLED')
    expect(Number(cancelled!.amountPaid)).toBe(0)
    expect(await prisma.paymentAllocation.count({ where: { invoiceId } })).toBe(0)
  })
})

describe('Invoice flow - inter-state', () => {
  it('charges IGST for inter-state', async () => {
    const form = makeInvoiceForm(partyId, itemId, { placeOfSupplyState: '27' })
    await run(() => createInvoiceAction({ status: 'idle' }, form))
    const inv = await prisma.invoice.findFirst({
      where: { businessId: bizId, isInterState: true },
      orderBy: { createdAt: 'desc' },
    })
    expect(inv).toBeTruthy()
    expect(Number(inv!.igstAmt)).toBeGreaterThan(0)
    expect(Number(inv!.cgstAmt)).toBe(0)
  })
})

describe('Invoice validation', () => {
  it('rejects empty lines', async () => {
    const form = new FormData()
    form.set('partyId', partyId)
    form.set('date', '2024-01-15')
    form.set('placeOfSupplyState', '33')
    form.set('isGst', 'true')
    form.set('lines', JSON.stringify([]))
    const result = await createInvoiceAction({ status: 'idle' }, form)
    expect(result.status).toBe('error')
  })

  it('rejects another business party', async () => {
    const form = makeInvoiceForm(otherPartyId, itemId)
    const result = await createInvoiceAction({ status: 'idle' }, form)
    expect(result.status).toBe('error')
    expect(result.status === 'error' && (result as { fieldErrors?: Record<string, string> }).fieldErrors?.partyId).toBeTruthy()
  })

  it('rejects another business item', async () => {
    const form = makeInvoiceForm(partyId, otherItemId)
    const result = await createInvoiceAction({ status: 'idle' }, form)
    expect(result.status).toBe('error')
  })
})

describe('Cancel invoice', () => {
  it('cancels unpaid invoice and restores stock', async () => {
    const before = await prisma.item.findUnique({ where: { id: itemId } })
    await run(() => createInvoiceAction({ status: 'idle' }, makeInvoiceForm(partyId, itemId)))
    const inv = await prisma.invoice.findFirst({ where: { businessId: bizId, status: 'UNPAID' }, orderBy: { createdAt: 'desc' } })
    const after = await prisma.item.findUnique({ where: { id: itemId } })
    expect(Number(after!.stockQty)).toBe(Number(before!.stockQty) - 2)

    const cancelForm = new FormData()
    cancelForm.set('invoiceId', inv!.id)
    await run(() => deleteInvoiceAction(cancelForm))

    const restored = await prisma.item.findUnique({ where: { id: itemId } })
    expect(Number(restored!.stockQty)).toBe(Number(before!.stockQty))

    const cancelled = await prisma.invoice.findUnique({ where: { id: inv!.id } })
    expect(cancelled!.status).toBe('CANCELLED')
  })
})

describe('Concurrency', () => {
  it('five concurrent creates get unique numbers', async () => {
    const forms = Array.from({ length: 5 }, () => makeInvoiceForm(partyId, itemId))
    await Promise.all(forms.map((f) => run(() => createInvoiceAction({ status: 'idle' }, f))))
    const invoices = await prisma.invoice.findMany({
      where: { businessId: bizId },
      orderBy: { createdAt: 'desc' },
      take: 5,
    })
    const numbers = invoices.map((i) => i.number)
    expect(new Set(numbers).size).toBe(5)
  })
})

describe('Non-GST bills', () => {
  it('uses its own series, charges no tax, stock still moves', async () => {
    const before = await prisma.item.findUnique({ where: { id: itemId } })
    const form = makeInvoiceForm(partyId, itemId, { isGst: 'false' })
    await run(() => createInvoiceAction({ status: 'idle' }, form))
    const inv = await prisma.invoice.findFirst({
      where: { businessId: bizId, isGst: false },
      orderBy: { createdAt: 'desc' },
    })
    expect(inv).toBeTruthy()
    expect(inv!.number).toMatch(/^TN\//)
    expect(Number(inv!.cgstAmt)).toBe(0)
    expect(Number(inv!.igstAmt)).toBe(0)
    const after = await prisma.item.findUnique({ where: { id: itemId } })
    expect(Number(after!.stockQty)).toBe(Number(before!.stockQty) - 2)

    // GST series uses T- prefix; non-GST uses TN-
    const gstInvoices = await prisma.invoice.findMany({
      where: { businessId: bizId, isGst: true },
    })
    expect(gstInvoices.every((i) => i.number.startsWith('T/'))).toBe(true)
    const nonGstInvoices = await prisma.invoice.findMany({
      where: { businessId: bizId, isGst: false },
    })
    expect(nonGstInvoices.every((i) => i.number.startsWith('TN/'))).toBe(true)
  })
})

describe('Party statement', () => {
  it('agrees with partyOutstanding', async () => {
    const statement = await partyStatement(bizId, partyId)
    const outstanding = await partyOutstanding(bizId)
    const outstandingForParty = outstanding.get(partyId)
    expect(statement.closing.toFixed(2)).toBe(outstandingForParty?.toFixed(2))
  })

  it('shows nothing for a party in another business', async () => {
    const statement = await partyStatement(bizId, otherPartyId)
    expect(statement.rows).toHaveLength(0)
    expect(statement.opening.isZero()).toBe(true)
  })
})

describe('Tenant isolation', () => {
  it('scoped lookup does not surface another business invoice', async () => {
    await run(() => createInvoiceAction({ status: 'idle' }, makeInvoiceForm(partyId, itemId)))
    // Try to look up a bizId invoice using otherBizId scope
    const allInvoices = await prisma.invoice.findMany({ where: { businessId: bizId } })
    for (const inv of allInvoices) {
      const found = await prisma.invoice.findFirst({
        where: { id: inv.id, businessId: otherBizId },
      })
      expect(found).toBeNull()
    }
  })
})
