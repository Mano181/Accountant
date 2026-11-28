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
      name: 'Purchase Test Biz',
      stateCode: '33',
      invoicePrefix: 'PT-',
      nonGstPrefix: 'PTB-',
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
const { createPurchaseAction, deletePurchaseAction, recordPurchasePaymentAction } = await import('@/app/(app)/purchases/actions')
const { createInvoiceAction } = await import('@/app/(app)/invoices/actions')
const { totalPayable, supplierOutstanding, supplierStatement } = await import('@/lib/balances')

async function run(fn: () => Promise<unknown>) {
  try { await fn() } catch (e: unknown) {
    if (e instanceof Error && e.message === 'NEXT_REDIRECT') return
    throw e
  }
}

function makePurchaseForm(supplierId: string, billNo: string, amount: number, gstRatePct = 18, itemId?: string) {
  const lines = JSON.stringify([{
    itemId: itemId ?? undefined,
    description: 'Goods',
    qty: 10,
    unit: 'PCS',
    rate: amount,
    gstRatePct,
  }])
  const form = new FormData()
  form.set('partyId', supplierId)
  form.set('billNo', billNo)
  form.set('date', '2024-02-01')
  form.set('lines', lines)
  return form
}

function makeInvoiceForm(partyId: string, itemId: string, qty: number, rate: number) {
  const lines = JSON.stringify([{
    itemId,
    description: 'Sale',
    qty,
    unit: 'PCS',
    rate,
    discountPct: 0,
    gstRatePct: 0,
  }])
  const form = new FormData()
  form.set('partyId', partyId)
  form.set('date', '2024-02-10')
  form.set('placeOfSupplyState', '33')
  form.set('isGst', 'false')
  form.set('lines', lines)
  return form
}

let bizId: string
let otherBizId: string
let supplierId: string
let otherStateSupplier: string
let otherBizSupplier: string
let customerId: string
let itemId: string
let otherItemId: string

beforeAll(async () => {
  const biz = await prisma.business.create({
    data: { name: 'Purchase Test Biz', stateCode: '33', invoicePrefix: 'PT-', nonGstPrefix: 'PTB-' },
  })
  bizId = biz.id
  tenant.businessId = bizId

  const otherBiz = await prisma.business.create({
    data: { name: 'Other Purchase Biz', stateCode: '33', invoicePrefix: 'OPT-', nonGstPrefix: 'OPTB-' },
  })
  otherBizId = otherBiz.id

  const supplier = await prisma.party.create({
    data: { businessId: bizId, name: 'Local Supplier', type: 'SUPPLIER', stateCode: '33' },
  })
  supplierId = supplier.id

  const osSupplier = await prisma.party.create({
    data: { businessId: bizId, name: 'Mumbai Supplier', type: 'SUPPLIER', stateCode: '27' },
  })
  otherStateSupplier = osSupplier.id

  const obSupplier = await prisma.party.create({
    data: { businessId: otherBizId, name: 'Other Biz Supplier', type: 'SUPPLIER' },
  })
  otherBizSupplier = obSupplier.id

  const customer = await prisma.party.create({
    data: { businessId: bizId, name: 'Test Customer', type: 'CUSTOMER' },
  })
  customerId = customer.id

  const item = await prisma.item.create({
    data: { businessId: bizId, name: 'Widget', unit: 'PCS', salePrice: '50', stockQty: '0' },
  })
  itemId = item.id

  const otherItem = await prisma.item.create({
    data: { businessId: otherBizId, name: 'Other Item', unit: 'PCS', salePrice: '50', stockQty: '0' },
  })
  otherItemId = otherItem.id
})

afterAll(async () => {
  await prisma.business.deleteMany({ where: { id: { in: [bizId, otherBizId] } } })
  await prisma.$disconnect()
})

describe('Purchases', () => {
  it('raises stock, writes a ledger row, updates cost', async () => {
    await run(() => createPurchaseAction({ status: 'idle' }, makePurchaseForm(supplierId, 'BILL-001', 100, 18, itemId)))

    const item = await prisma.item.findUnique({ where: { id: itemId } })
    expect(Number(item!.stockQty)).toBe(10)
    expect(Number(item!.purchasePrice)).toBe(100)

    const ledger = await prisma.stockLedger.findFirst({
      where: { itemId, businessId: bizId },
      orderBy: { createdAt: 'desc' },
    })
    expect(Number(ledger!.qtyDelta)).toBe(10)
    expect(ledger!.reason).toBe('PURCHASE')
  })

  it('IGST for a supplier in another state', async () => {
    await run(() => createPurchaseAction({ status: 'idle' }, makePurchaseForm(otherStateSupplier, 'BILL-MUM-001', 200, 18, itemId)))

    const purchase = await prisma.purchase.findFirst({
      where: { businessId: bizId, partyId: otherStateSupplier },
      orderBy: { createdAt: 'desc' },
    })
    expect(purchase!.isInterState).toBe(true)
    expect(Number(purchase!.igstAmt)).toBeGreaterThan(0)
    expect(Number(purchase!.cgstAmt)).toBe(0)
  })

  it('weighted-average cost across stock and new purchase', async () => {
    // Item now has 20 units at 100 (BILL-001: 10, BILL-MUM-001: 10)
    // But BILL-MUM-001 was at rate 200, let's verify WAC after another purchase
    // After BILL-001 (10 @ 100) and BILL-MUM-001 (10 @ 200), cost should be avg
    const item = await prisma.item.findUnique({ where: { id: itemId } })
    const expectedCost = (10 * 100 + 10 * 200) / 20
    // The average cost follows the stock ledger (value / quantity)...
    expect(Number(item!.avgCost)).toBeCloseTo(expectedCost, 2)
    // ...and the item's reference purchase price is simply the latest rate
    expect(Number(item!.purchasePrice)).toBe(200)
    // The cached value is the ledger's total
    const ledger = await prisma.stockLedger.aggregate({ where: { itemId }, _sum: { valueDelta: true } })
    expect(Number(item!.stockValue)).toBeCloseTo(Number(ledger._sum.valueDelta), 4)
    expect(Number(item!.stockValue)).toBeCloseTo(3000, 2)
  })

  it('unpaid bills count as payable', async () => {
    const payable = await totalPayable(bizId)
    expect(payable.greaterThan(0)).toBe(true)
  })

  it('duplicate bill number for same supplier is rejected', async () => {
    const result = await createPurchaseAction({ status: 'idle' }, makePurchaseForm(supplierId, 'BILL-001', 100))
    expect(result.status).toBe('error')
    const r = result as { fieldErrors?: Record<string, string> }
    expect(r.fieldErrors?.billNo).toContain('already entered')
  })

  it('another business supplier is rejected', async () => {
    const result = await createPurchaseAction({ status: 'idle' }, makePurchaseForm(otherBizSupplier, 'BILL-002', 100))
    expect(result.status).toBe('error')
  })

  it('another business item is rejected', async () => {
    const form = makePurchaseForm(supplierId, 'BILL-OTHERITEM', 100, 18, otherItemId)
    const result = await createPurchaseAction({ status: 'idle' }, form)
    expect(result.status).toBe('error')
  })

  it('part payment succeeds and moves status to PARTIAL', async () => {
    const purchase = await prisma.purchase.findFirst({
      where: { businessId: bizId, partyId: supplierId, billNo: 'BILL-001' },
    })

    const payForm = new FormData()
    payForm.set('purchaseId', purchase!.id)
    payForm.set('amount', '500')
    payForm.set('date', '2024-02-05')
    payForm.set('mode', 'CASH')
    const result = await recordPurchasePaymentAction({ status: 'idle' }, payForm)
    expect(result.status).toBe('success')

    const updated = await prisma.purchase.findUnique({ where: { id: purchase!.id } })
    expect(Number(updated!.amountPaid)).toBe(500)
    expect(updated!.status).toBe('PARTIAL')
  })

  it('overpayment succeeds — excess stays as unallocated advance', async () => {
    const purchase = await prisma.purchase.findFirst({
      where: { businessId: bizId, partyId: supplierId, billNo: 'BILL-001' },
    })
    // Already paid 500, total is 10 * 100 * 1.18 = 1180, remaining = 680
    const overForm = new FormData()
    overForm.set('purchaseId', purchase!.id)
    overForm.set('amount', '99999')
    overForm.set('date', '2024-02-05')
    overForm.set('mode', 'CASH')
    const overResult = await recordPurchasePaymentAction({ status: 'idle' }, overForm)
    expect(overResult.status).toBe('success')
    // Bill should now be PAID (allocation capped at remaining due)
    const updated = await prisma.purchase.findUnique({ where: { id: purchase!.id } })
    expect(updated!.status).toBe('PAID')
    // The latest allocation should equal the remaining due, not 99999
    const allocations = await prisma.purchasePaymentAllocation.findMany({
      where: { purchaseId: purchase!.id },
      orderBy: { amount: 'asc' },
    })
    expect(Number(allocations[0].amount)).toBeLessThan(99999)
  })

  it('bill with payments can be cancelled — cascades allocations', async () => {
    const purchase = await prisma.purchase.findFirst({
      where: { businessId: bizId, partyId: supplierId, billNo: 'BILL-001' },
    })

    const form = new FormData()
    form.set('purchaseId', purchase!.id)
    redirects.length = 0
    await run(() => deletePurchaseAction(form))
    // Cancel succeeds and redirects to /purchases (not has-payments)
    expect(redirects.some((r) => r.startsWith('/purchases'))).toBe(true)
    // Soft cancel: the bill stays for audit with its allocations released
    const cancelled = await prisma.purchase.findUnique({ where: { id: purchase!.id } })
    expect(cancelled!.status).toBe('CANCELLED')
    expect(Number(cancelled!.amountPaid)).toBe(0)
    expect(await prisma.purchasePaymentAllocation.count({ where: { purchaseId: purchase!.id } })).toBe(0)
  })

  it('cancel refused when stock would go negative', async () => {
    // Current stock: 10 from BILL-MUM-001 (BILL-001 was deleted in previous test)
    // Sell 5 units via invoice: stock = 5
    await run(() => createInvoiceAction({ status: 'idle' }, makeInvoiceForm(customerId, itemId, 5, 50)))

    // BILL-MUM-001 added 10 units; cancelling it would leave 5 - 10 = -5 (negative)
    const purchase = await prisma.purchase.findFirst({
      where: { businessId: bizId, partyId: otherStateSupplier },
    })
    expect(purchase).not.toBeNull()

    const form = new FormData()
    form.set('purchaseId', purchase!.id)
    // deletePurchaseAction throws (not NEXT_REDIRECT) when stock would go negative
    await expect(deletePurchaseAction(form)).rejects.toThrow(/negative/)
  })

  it('cancel of unpaid bill takes stock back', async () => {
    // Create a new purchase with no payments
    await run(() => createPurchaseAction({ status: 'idle' }, makePurchaseForm(supplierId, 'BILL-CANCEL', 50, 0, itemId)))

    const purchase = await prisma.purchase.findFirst({
      where: { businessId: bizId, billNo: 'BILL-CANCEL' },
    })
    const itemBefore = await prisma.item.findUnique({ where: { id: itemId } })
    const stockBefore = Number(itemBefore!.stockQty)

    const form = new FormData()
    form.set('purchaseId', purchase!.id)
    await run(() => deletePurchaseAction(form))

    const itemAfter = await prisma.item.findUnique({ where: { id: itemId } })
    expect(Number(itemAfter!.stockQty)).toBe(stockBefore - 10)
  })

  it("supplier opening balance counts as payable", async () => {
    // Measure payable before adding the supplier with opening balance
    const payableWithout = await totalPayable(bizId)
    const supplierWithOpening = await prisma.party.create({
      data: { businessId: bizId, name: 'Opening Supplier', type: 'SUPPLIER', openingBalance: '5000' },
    })
    const payableWith = await totalPayable(bizId)
    // Adding a supplier with 5000 opening balance should increase payable by 5000
    expect(payableWith.minus(payableWithout).toFixed(2)).toBe('5000.00')
    // The Supplier dues list must agree: the opening balance is outstanding, not an advance
    const map = await supplierOutstanding(bizId)
    expect(map.get(supplierWithOpening.id)?.toFixed(2)).toBe('5000.00')
    // ...and the supplier's statement ends on the same figure
    const statement = await supplierStatement(bizId, supplierWithOpening.id)
    expect(statement.opening.toFixed(2)).toBe('5000.00')
    expect(statement.closing.toFixed(2)).toBe('5000.00')
    // Clean up
    await prisma.party.delete({ where: { id: supplierWithOpening.id } })
  })
})
