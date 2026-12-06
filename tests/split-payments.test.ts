import 'dotenv/config'
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

vi.mock('next/cache', () => ({ revalidatePath: () => {}, revalidateTag: () => {} }))
vi.mock('next/navigation', () => ({
  redirect: () => { throw new Error('NEXT_REDIRECT') },
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
}))

const ctx = { businessId: '', lockedThrough: null as Date | null }
vi.mock('@/lib/tenant', () => ({
  requireBusiness: async () => ({
    userId: 'test-user', role: 'OWNER',
    business: { id: ctx.businessId, name: 'Split Biz', stateCode: '33', invoicePrefix: 'SP-', nonGstPrefix: 'SPN-', lockedThrough: ctx.lockedThrough },
  }),
}))

const { prisma } = await import('@/lib/db')
const inv = await import('@/app/(app)/invoices/actions')
const pur = await import('@/app/(app)/purchases/actions')
const payIn = await import('@/app/(app)/payments/actions')
const payOut = await import('@/app/(app)/payment-outs/actions')
const { verifyLedger } = await import('@/lib/ledger')
const { accountBalances } = await import('@/lib/accounts')
const { balanceSheet } = await import('@/lib/reports')
const { readSplits } = await import('@/lib/schemas/payment')

const idle = { status: 'idle' } as const
async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try { return await fn() } catch (e) { if (e instanceof Error && e.message === 'NEXT_REDIRECT') return undefined; throw e }
}
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f }
const S = (...s: { mode: string; amount: number | string; reference?: string; accountId?: string }[]) => JSON.stringify(s)

let bizId = '', cust = '', cust2 = '', supp = '', itemId = '', iob = ''
const lines = (qty: number, rate: number) => JSON.stringify([{ itemId, description: 'Widget', hsnCode: '8414', qty, unit: 'PCS', rate, discountPct: 0, gstRatePct: 0 }])
const purLines = (qty: number, rate: number) => JSON.stringify([{ itemId, description: 'Widget', hsnCode: '8414', qty, unit: 'PCS', rate, gstRatePct: 0 }])
const base = (extra: Record<string, string> = {}) => form({ partyId: cust, date: '2032-05-10', placeOfSupplyState: '33', isGst: 'true', lines: lines(1, 6200), ...extra })
const lastInvoice = () => prisma.invoice.findFirstOrThrow({ where: { businessId: bizId }, orderBy: { createdAt: 'desc' } })
const counts = async () => ({
  invoices: await prisma.invoice.count({ where: { businessId: bizId } }),
  payments: await prisma.payment.count({ where: { businessId: bizId } }),
  purchasePayments: await prisma.purchasePayment.count({ where: { businessId: bizId } }),
})
const balanceOf = async (id: string) => (await accountBalances(bizId)).accounts.find((a) => a.id === id)!.balance.toNumber()

beforeAll(async () => {
  bizId = (await prisma.business.create({ data: { name: 'Split Biz', stateCode: '33', invoicePrefix: 'SP-', nonGstPrefix: 'SPN-' } })).id
  ctx.businessId = bizId
  cust = (await prisma.party.create({ data: { businessId: bizId, name: 'Split Cust', type: 'CUSTOMER', stateCode: '33' } })).id
  cust2 = (await prisma.party.create({ data: { businessId: bizId, name: 'Split Cust 2', type: 'CUSTOMER', stateCode: '33' } })).id
  supp = (await prisma.party.create({ data: { businessId: bizId, name: 'Split Supp', type: 'SUPPLIER', stateCode: '33' } })).id
  itemId = (await prisma.item.create({ data: { businessId: bizId, name: 'Widget', unit: 'PCS', salePrice: '1000', stockQty: '100' } })).id
  // Cash and a main bank account come on first use; a second bank account for UPI
  await prisma.moneyAccount.create({ data: { businessId: bizId, name: 'Cash', type: 'CASH' } })
  await prisma.moneyAccount.create({ data: { businessId: bizId, name: 'Bank', type: 'BANK' } })
  iob = (await prisma.moneyAccount.create({ data: { businessId: bizId, name: 'IOB', type: 'BANK' } })).id
})
afterAll(async () => { await prisma.business.deleteMany({ where: { id: bizId } }) })

describe('splits parsing', () => {
  it('is null without the field, and turns lines into the single-payment fields when present', () => {
    expect(readSplits({ amount: '5', mode: 'CASH' })).toMatchObject({ ok: true, splits: null })
    const r = readSplits({ splits: S({ mode: 'CASH', amount: '3000' }, { mode: 'UPI', amount: '3200.50', reference: 'UTR1' }) })
    expect(r.ok && r.raw.amount).toBe('6200.50')
    expect(r.ok && r.raw.mode).toBe('CASH')
  })
  it('refuses empty, zero, more than 4 lines, bad modes and bad JSON', () => {
    for (const bad of ['[]', S({ mode: 'CASH', amount: 0 }), S(...Array.from({ length: 5 }, () => ({ mode: 'CASH', amount: 1 }))), S({ mode: 'BARTER', amount: 5 }), '{nope']) {
      expect(readSplits({ splits: bad }).ok, bad).toBe(false)
    }
  })
})

describe('received now, split across modes', () => {
  it('records one payment per line, settles the invoice, posts each to its own account, and audits once', async () => {
    const cashBefore = await balanceOf((await prisma.moneyAccount.findFirstOrThrow({ where: { businessId: bizId, type: 'CASH' } })).id)
    await run(() => inv.createInvoiceAction(idle, base({ receivedNow: '1', splits: S({ mode: 'CASH', amount: 3000 }, { mode: 'UPI', amount: 3200, reference: 'UTR9', accountId: iob }) })))
    const i = await lastInvoice()
    expect(i.status).toBe('PAID')
    expect(Number(i.amountPaid)).toBe(6200)
    const allocs = await prisma.paymentAllocation.findMany({ where: { invoiceId: i.id }, include: { payment: true }, orderBy: { amount: 'asc' } })
    expect(allocs.map((a) => [a.payment.mode, Number(a.amount)])).toEqual([['CASH', 3000], ['UPI', 3200]])
    expect(allocs.find((a) => a.payment.mode === 'UPI')?.payment.reference).toBe('UTR9')
    expect(allocs.every((a) => a.payment.partyId === cust)).toBe(true)
    const cash = (await accountBalances(bizId)).accounts.find((a) => a.type === 'CASH')!
    expect(cash.balance.toNumber()).toBe(cashBefore + 3000)
    expect(await balanceOf(iob)).toBe(3200)
    expect(await verifyLedger(bizId)).toEqual([])
    const log = await prisma.auditLog.findMany({ where: { businessId: bizId, action: 'payment.record', entityId: i.id } })
    expect(log).toHaveLength(1)
    expect(log[0].summary).toContain('Cash 3000.00, UPI 3200.00')
    const bs = await balanceSheet(bizId, new Date('2033-01-01T00:00:00Z'))
    expect(bs.balanced).toBe(true)
  })

  it('lines adding up to more than the total are refused with nothing written', async () => {
    const before = await counts()
    const r = await run(() => inv.createInvoiceAction(idle, base({ receivedNow: '1', splits: S({ mode: 'CASH', amount: 4000 }, { mode: 'UPI', amount: 2300 }) })))
    expect(r?.status).toBe('error')
    expect(await counts()).toEqual(before)
  })

  it('a cheque line stays RECEIVED and is not bank money', async () => {
    const bankBefore = (await accountBalances(bizId)).bank.toNumber()
    const inHandBefore = (await accountBalances(bizId)).chequesInHand.toNumber()
    await run(() => inv.createInvoiceAction(idle, base({ lines: lines(1, 1000), receivedNow: '1', splits: S({ mode: 'CASH', amount: 400 }, { mode: 'CHEQUE', amount: 600, reference: '000077' }) })))
    const i = await lastInvoice()
    expect(i.status).toBe('PAID')
    const chq = await prisma.payment.findFirstOrThrow({ where: { businessId: bizId, mode: 'CHEQUE' } })
    expect(chq.chequeStatus).toBe('RECEIVED')
    const s = await accountBalances(bizId)
    expect(s.bank.toNumber()).toBe(bankBefore)
    expect(s.chequesInHand.toNumber()).toBe(inHandBefore + 600)
    expect(await verifyLedger(bizId)).toEqual([])
  })

  it('a walk-in invoice can be split too', async () => {
    await run(() => inv.createInvoiceAction(idle, base({ partyId: '', lines: lines(1, 500), receivedNow: '1', splits: S({ mode: 'CASH', amount: 200 }, { mode: 'UPI', amount: 300 }) })))
    const i = await lastInvoice()
    expect(i.partyId).toBeNull()
    expect(i.status).toBe('PAID')
    expect(await prisma.paymentAllocation.count({ where: { invoiceId: i.id } })).toBe(2)
    expect(await verifyLedger(bizId)).toEqual([])
  })

  it('the legacy single mode/amount fields still work', async () => {
    await run(() => inv.createInvoiceAction(idle, base({ lines: lines(1, 800), receivedNow: '1', receivedAmount: '300', receivedMode: 'UPI' })))
    const i = await lastInvoice()
    expect(i.status).toBe('PARTIAL')
    const a = await prisma.paymentAllocation.findMany({ where: { invoiceId: i.id }, include: { payment: true } })
    expect(a).toHaveLength(1)
    expect(a[0].payment.mode).toBe('UPI')
    expect(await verifyLedger(bizId)).toEqual([])
  })
})

describe('invoice detail page payment', () => {
  let invoiceId = ''
  it('splits a payment, and refuses lines above the due with nothing written', async () => {
    await run(() => inv.createInvoiceAction(idle, base({ partyId: cust2, lines: lines(1, 1000) })))
    invoiceId = (await lastInvoice()).id
    const before = await counts()
    const over = await inv.recordPaymentAction(idle, form({ invoiceId, date: '2032-05-11', splits: S({ mode: 'CASH', amount: 600 }, { mode: 'UPI', amount: 500 }) }))
    expect(over.status).toBe('error')
    expect(over.status === 'error' && over.message).toMatch(/more than the ₹1000\.00 due/)
    expect(await counts()).toEqual(before)

    const ok = await inv.recordPaymentAction(idle, form({ invoiceId, date: '2032-05-11', splits: S({ mode: 'CASH', amount: 600 }, { mode: 'UPI', amount: 400 }) }))
    expect(ok.status).toBe('success')
    const i = await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } })
    expect(i.status).toBe('PAID')
    expect((await counts()).payments).toBe(before.payments + 2)
    expect(await verifyLedger(bizId)).toEqual([])
  })

  it('a single legacy mode/amount payment is unchanged', async () => {
    await run(() => inv.createInvoiceAction(idle, base({ partyId: cust2, lines: lines(1, 700) })))
    const id = (await lastInvoice()).id
    const before = await counts()
    const r = await inv.recordPaymentAction(idle, form({ invoiceId: id, date: '2032-05-12', amount: '700', mode: 'BANK', reference: 'N1' }))
    expect(r.status).toBe('success')
    expect((await counts()).payments).toBe(before.payments + 1)
    const p = await prisma.payment.findFirstOrThrow({ where: { businessId: bizId, reference: 'N1' } })
    expect(p.mode).toBe('BANK')
    expect(await verifyLedger(bizId)).toEqual([])
  })
})

describe('party-level split payment', () => {
  it('allocates each line oldest-first across invoices in one transaction', async () => {
    const c = (await prisma.party.create({ data: { businessId: bizId, name: 'Oldest First', type: 'CUSTOMER', stateCode: '33' } })).id
    await run(() => inv.createInvoiceAction(idle, base({ partyId: c, date: '2032-06-01', lines: lines(1, 1000) })))
    const older = await lastInvoice()
    await run(() => inv.createInvoiceAction(idle, base({ partyId: c, date: '2032-06-05', lines: lines(1, 1500) })))
    const newer = await lastInvoice()

    const r = await inv.receivePartyPaymentAction(idle, form({ partyId: c, date: '2032-06-10', splits: S({ mode: 'CASH', amount: 800 }, { mode: 'UPI', amount: 1000, accountId: iob }) }))
    expect(r.status).toBe('success')
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: older.id } })).status).toBe('PAID')
    const n = await prisma.invoice.findUniqueOrThrow({ where: { id: newer.id } })
    expect(n.status).toBe('PARTIAL')
    expect(Number(n.amountPaid)).toBe(800)
    const pays = await prisma.payment.findMany({ where: { partyId: c }, orderBy: { amount: 'asc' } })
    expect(pays.map((p) => [p.mode, Number(p.amount)])).toEqual([['CASH', 800], ['UPI', 1000]])
    const log = await prisma.auditLog.findFirstOrThrow({ where: { businessId: bizId, entityId: c, action: 'payment.record' } })
    expect(log.summary).toContain('Cash 800.00, UPI 1000.00')
    expect(log.summary).toContain('2 invoices')
    expect(await verifyLedger(bizId)).toEqual([])
  })

  it('the standalone form splits inline allocations across the lines', async () => {
    const c = (await prisma.party.create({ data: { businessId: bizId, name: 'Standalone', type: 'CUSTOMER', stateCode: '33' } })).id
    await run(() => inv.createInvoiceAction(idle, base({ partyId: c, date: '2032-07-01', lines: lines(1, 1000) })))
    const a = await lastInvoice()
    await run(() => inv.createInvoiceAction(idle, base({ partyId: c, date: '2032-07-02', lines: lines(1, 500) })))
    const b = await lastInvoice()
    await run(() => payIn.createPaymentAction(idle, form({ partyId: c, date: '2032-07-10', splits: S({ mode: 'CASH', amount: 900 }, { mode: 'UPI', amount: 600 }), [`alloc_${a.id}`]: '1000', [`alloc_${b.id}`]: '500' })))
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: a.id } })).status).toBe('PAID')
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: b.id } })).status).toBe('PAID')
    expect(await prisma.payment.count({ where: { partyId: c } })).toBe(2)
    expect(await verifyLedger(bizId)).toEqual([])
  })
})

describe('supplier side', () => {
  it('paid now split on a bill, and a cheque line is ISSUED', async () => {
    await run(() => pur.createPurchaseAction(idle, form({ partyId: supp, billNo: 'SP-1', date: '2032-05-11', lines: purLines(2, 500), paidNow: '1', splits: S({ mode: 'BANK', amount: 300 }, { mode: 'CASH', amount: 200 }) })))
    const p = await prisma.purchase.findFirstOrThrow({ where: { businessId: bizId, billNo: 'SP-1' } })
    expect(p.status).toBe('PARTIAL')
    expect(Number(p.amountPaid)).toBe(500)
    expect(await prisma.purchasePaymentAllocation.count({ where: { purchaseId: p.id } })).toBe(2)

    await run(() => pur.createPurchaseAction(idle, form({ partyId: supp, billNo: 'SP-2', date: '2032-05-11', lines: purLines(1, 500), paidNow: '1', splits: S({ mode: 'UPI', amount: 100 }, { mode: 'CHEQUE', amount: 400, reference: '12' }) })))
    const p2 = await prisma.purchase.findFirstOrThrow({ where: { businessId: bizId, billNo: 'SP-2' } })
    expect(p2.status).toBe('PAID')
    const chq = await prisma.purchasePayment.findFirstOrThrow({ where: { businessId: bizId, mode: 'CHEQUE' } })
    expect(chq.chequeStatus).toBe('ISSUED')
    expect(await verifyLedger(bizId)).toEqual([])
  })

  it('paid-now lines above the bill total are refused with nothing written', async () => {
    const before = await counts()
    const r = await run(() => pur.createPurchaseAction(idle, form({ partyId: supp, billNo: 'SP-3', date: '2032-05-11', lines: purLines(1, 500), paidNow: '1', splits: S({ mode: 'CASH', amount: 300 }, { mode: 'UPI', amount: 300 }) })))
    expect(r?.status).toBe('error')
    expect(await prisma.purchase.count({ where: { businessId: bizId, billNo: 'SP-3' } })).toBe(0)
    expect(await counts()).toEqual(before)
  })

  it('bill detail page and supplier-level payments split too', async () => {
    await run(() => pur.createPurchaseAction(idle, form({ partyId: supp, billNo: 'SP-4', date: '2032-06-01', lines: purLines(1, 1000) })))
    const bill = await prisma.purchase.findFirstOrThrow({ where: { businessId: bizId, billNo: 'SP-4' } })
    const over = await pur.recordPurchasePaymentAction(idle, form({ purchaseId: bill.id, date: '2032-06-02', splits: S({ mode: 'CASH', amount: 700 }, { mode: 'UPI', amount: 400 }) }))
    expect(over.status).toBe('error')
    const ok = await pur.recordPurchasePaymentAction(idle, form({ purchaseId: bill.id, date: '2032-06-02', splits: S({ mode: 'CASH', amount: 700 }, { mode: 'UPI', amount: 300 }) }))
    expect(ok.status).toBe('success')
    expect(Number((await prisma.purchase.findUniqueOrThrow({ where: { id: bill.id } })).amountPaid)).toBe(1000)

    await run(() => pur.createPurchaseAction(idle, form({ partyId: supp, billNo: 'SP-5', date: '2032-06-03', lines: purLines(1, 600) })))
    await run(() => pur.createPurchaseAction(idle, form({ partyId: supp, billNo: 'SP-6', date: '2032-06-04', lines: purLines(1, 600) })))
    const r = await pur.paySupplierAction(idle, form({ partyId: supp, date: '2032-06-10', splits: S({ mode: 'CASH', amount: 500 }, { mode: 'BANK', amount: 700 }) }))
    expect(r.status).toBe('success')
    const b5 = await prisma.purchase.findFirstOrThrow({ where: { businessId: bizId, billNo: 'SP-5' } })
    const b6 = await prisma.purchase.findFirstOrThrow({ where: { businessId: bizId, billNo: 'SP-6' } })
    // the older SP-1 (500 still due) is settled first, then SP-5, leaving 100 on SP-6
    expect((await prisma.purchase.findFirstOrThrow({ where: { businessId: bizId, billNo: 'SP-1' } })).status).toBe('PAID')
    expect(b5.status).toBe('PAID')
    expect(Number(b6.amountPaid)).toBe(100)

    await run(() => payOut.createPurchasePaymentAction(idle, form({ partyId: supp, date: '2032-06-12', splits: S({ mode: 'CASH', amount: 100 }, { mode: 'UPI', amount: 200 }), autoAllocate: '1' })))
    expect(await verifyLedger(bizId)).toEqual([])
  })
})

describe('period lock', () => {
  it('refuses a split payment dated inside the lock, with no rows written', async () => {
    await run(() => inv.createInvoiceAction(idle, base({ partyId: cust2, date: '2032-08-01', lines: lines(1, 1000) })))
    const i = await lastInvoice()
    ctx.lockedThrough = new Date('2032-08-31T00:00:00Z')
    try {
      const before = await counts()
      const r = await inv.recordPaymentAction(idle, form({ invoiceId: i.id, date: '2032-08-15', splits: S({ mode: 'CASH', amount: 500 }, { mode: 'UPI', amount: 500 }) }))
      expect(r.status).toBe('error')
      expect(r.status === 'error' && r.message).toMatch(/locked/i)
      const p = await inv.receivePartyPaymentAction(idle, form({ partyId: cust2, date: '2032-08-15', splits: S({ mode: 'CASH', amount: 100 }, { mode: 'UPI', amount: 100 }) }))
      expect(p.status).toBe('error')
      expect(await counts()).toEqual(before)
    } finally { ctx.lockedThrough = null }
  })
})
