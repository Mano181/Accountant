import 'dotenv/config'
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'

vi.mock('next/cache', () => ({ revalidatePath: () => {}, revalidateTag: () => {} }))

const redirects: string[] = []
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { redirects.push(url); throw new Error('NEXT_REDIRECT') },
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
}))

const tenant: { businessId: string; role?: string; lockedThrough: Date | null } = { businessId: '', lockedThrough: null }
vi.mock('@/lib/tenant', () => ({
  requireBusiness: async () => ({
    userId: 'test-user',
    role: tenant.role,
    business: { id: tenant.businessId, name: 'Edit Pay Biz', stateCode: '33', lockedThrough: tenant.lockedThrough },
  }),
}))

const { prisma } = await import('@/lib/db')
const { updatePaymentAction, movePaymentsAction } = await import('@/app/(app)/payments/edit-actions')
const { recordInvoicePaymentTx, recordPurchasePaymentTx, allocateSupplierPaymentTx } = await import('@/lib/record-payment')
const { accountBalances } = await import('@/lib/accounts')
const { postSource, verifyLedger } = await import('@/lib/ledger')
const { idleState } = await import('@/lib/action-result')
const { default: Decimal } = await import('decimal.js')

const D = (s: string) => new Date(`${s}T00:00:00.000Z`)
const form = (o: Record<string, string | string[]>) => {
  const f = new FormData()
  for (const [k, v] of Object.entries(o)) for (const x of [v].flat()) f.append(k, x)
  return f
}
async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try { return await fn() } catch (e) { if (e instanceof Error && e.message === 'NEXT_REDIRECT') return undefined; throw e }
}
const edit = (kind: 'in' | 'out', id: string, o: Record<string, string>) =>
  run(() => updatePaymentAction(kind, id, idleState, form({ date: '2026-06-10', amount: '1000', mode: 'CASH', reference: '', ...o })))

let biz: string, otherBiz: string, customer: string, supplier: string
let n = 0

async function invoice(total: number, businessId = biz, partyId = customer) {
  const inv = await prisma.invoice.create({
    data: { businessId, partyId, number: `EP-${++n}`, date: D('2026-06-01'), isGst: false, isInterState: false, placeOfSupplyState: '33', subTotal: total, total },
  })
  await prisma.$transaction((tx) => postSource(tx, businessId, 'INVOICE', inv.id))
  return inv.id
}
async function bill(total: number) {
  const p = await prisma.purchase.create({ data: { businessId: biz, partyId: supplier, billNo: `B-${++n}`, date: D('2026-06-01'), isInterState: false, subTotal: total, total } })
  await prisma.$transaction((tx) => postSource(tx, biz, 'PURCHASE', p.id))
  return p.id
}
const payIn = async (invoiceId: string, amount: number, mode: 'CASH' | 'CHEQUE' = 'CASH', date = '2026-06-10', businessId = biz) =>
  (await prisma.$transaction((tx) => recordInvoicePaymentTx(tx, invoiceId, { businessId, date: D(date), amount, mode }))).paymentId

const inv = (id: string) => prisma.invoice.findUniqueOrThrow({ where: { id } })
const ledgerProblems = async () => JSON.stringify(await verifyLedger(biz))

let clean: string
beforeAll(async () => {
  const make = (name: string) => prisma.business.create({ data: { name, stateCode: '33', invoicePrefix: 'EP-', nonGstPrefix: 'EPB-' } })
  biz = (await make('Edit Pay Biz')).id
  otherBiz = (await make('Edit Pay Other')).id
  customer = (await prisma.party.create({ data: { businessId: biz, name: 'Lighthouse', type: 'CUSTOMER' } })).id
  supplier = (await prisma.party.create({ data: { businessId: biz, name: 'Radha', type: 'SUPPLIER' } })).id
  clean = await ledgerProblems()
})
afterAll(async () => { await prisma.business.deleteMany({ where: { id: { in: [biz, otherBiz] } } }) })
beforeEach(() => { tenant.businessId = biz; tenant.role = undefined; tenant.lockedThrough = null; redirects.length = 0 })

describe('editing one payment', () => {
  it('moves the money from cash to the bank and leaves the invoice paid', async () => {
    const i = await invoice(1000)
    const p = await payIn(i, 1000)
    const before = await accountBalances(biz)
    await edit('in', p, { mode: 'UPI', reference: 'UTR9' })
    const after = await accountBalances(biz)
    expect(after.cash.minus(before.cash).toNumber()).toBe(-1000)
    expect(after.bank.minus(before.bank).toNumber()).toBe(1000)
    expect((await inv(i)).status).toBe('PAID')
    expect(await prisma.payment.findUniqueOrThrow({ where: { id: p } })).toMatchObject({ mode: 'UPI', reference: 'UTR9' })
    expect(await ledgerProblems()).toBe(clean)
  })

  it('a smaller amount makes the invoice part due again; a bigger one settles it and keeps the rest as advance', async () => {
    const i = await invoice(1000)
    const p = await payIn(i, 1000)
    await edit('in', p, { amount: '400' })
    expect(await inv(i)).toMatchObject({ status: 'PARTIAL' })
    expect(Number((await inv(i)).amountPaid)).toBe(400)
    await edit('in', p, { amount: '1500' })
    expect(Number((await inv(i)).amountPaid)).toBe(1000)
    const pay = await prisma.payment.findUniqueOrThrow({ where: { id: p }, include: { allocations: true } })
    expect([Number(pay.amount), Number(pay.allocations[0].amount)]).toEqual([1500, 1000])
    expect(await ledgerProblems()).toBe(clean)
  })

  it('switching to a cheque takes the money out of the account until it clears', async () => {
    const p = await payIn(await invoice(1000), 1000)
    await edit('in', p, { mode: 'CHEQUE', reference: '000123' })
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: p } })).chequeStatus).toBe('RECEIVED')
    await edit('in', p, { mode: 'BANK' })
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: p } })).chequeStatus).toBeNull()
    expect(await ledgerProblems()).toBe(clean)
  })

  it('keeps a supplier discount and counts it towards the bill', async () => {
    const b = await bill(1000)
    await prisma.$transaction((tx) => allocateSupplierPaymentTx(tx, biz, supplier, D('2026-06-10'), { mode: 'CASH', amount: 900, reference: undefined, accountId: undefined }, new Decimal(100)))
    const p = await prisma.purchasePayment.findFirstOrThrow({ where: { businessId: biz, allocations: { some: { purchaseId: b } } } })
    await edit('out', p.id, { mode: 'BANK', amount: '700' })
    const after = await prisma.purchasePayment.findUniqueOrThrow({ where: { id: p.id } })
    expect([after.mode, Number(after.amount), Number(after.discount)]).toEqual(['BANK', 700, 100])
    expect(Number((await prisma.purchase.findUniqueOrThrow({ where: { id: b } })).amountPaid)).toBe(800)
    expect(await ledgerProblems()).toBe(clean)
  })

  it('refuses locked dates, old or new', async () => {
    const p = await payIn(await invoice(1000), 1000, 'CASH', '2026-05-10')
    tenant.lockedThrough = D('2026-05-31')
    expect(await edit('in', p, { mode: 'UPI', date: '2026-06-10' })).toMatchObject({ status: 'error' })
    const q = await payIn(await invoice(1000), 1000)
    expect(await edit('in', q, { mode: 'UPI', date: '2026-05-10' })).toMatchObject({ status: 'error' })
    expect((await prisma.payment.findMany({ where: { id: { in: [p, q] } } })).map((x) => x.mode)).toEqual(['CASH', 'CASH'])
  })

  it('refuses another business and staff', async () => {
    const c = (await prisma.party.create({ data: { businessId: otherBiz, name: 'X', type: 'CUSTOMER' } })).id
    const foreign = await payIn(await invoice(1000, otherBiz, c), 1000, 'CASH', '2026-06-10', otherBiz)
    expect(await edit('in', foreign, { mode: 'UPI' })).toMatchObject({ status: 'error' })
    const own = await payIn(await invoice(1000), 1000)
    tenant.role = 'STAFF'
    await edit('in', own, { mode: 'UPI' })
    expect(redirects.at(-1)).toContain('owner-only')
    expect((await prisma.payment.findMany({ where: { id: { in: [foreign, own] } } })).map((x) => x.mode)).toEqual(['CASH', 'CASH'])
  })
})

describe('moving many payments', () => {
  it('moves the ticked ones; leaves cheques, write-offs, locked months and other businesses alone', async () => {
    const ok = await payIn(await invoice(500), 500)
    const cheque = await payIn(await invoice(500), 500, 'CHEQUE')
    const locked = await payIn(await invoice(500), 500, 'CASH', '2026-05-10')
    const off = await prisma.$transaction(async (tx) => {
      const w = await tx.payment.create({ data: { businessId: biz, partyId: customer, date: D('2026-06-10'), amount: 5, writeOff: true } })
      await postSource(tx, biz, 'PAYMENT', w.id)
      return w.id
    })
    const foreign = (await prisma.payment.findFirstOrThrow({ where: { businessId: otherBiz } })).id
    tenant.lockedThrough = D('2026-05-31')
    await run(() => movePaymentsAction('in', form({ ids: [ok, cheque, locked, off, foreign], toMode: 'UPI' })))
    const mode = async (id: string) => (await prisma.payment.findUniqueOrThrow({ where: { id } })).mode
    expect(await Promise.all([ok, cheque, locked, off, foreign].map(mode))).toEqual(['UPI', 'CHEQUE', 'CASH', 'CASH', 'CASH'])
    expect(redirects.at(-1)).toContain('success=payments-moved')
    expect(redirects.at(-1)).toContain('warning=payments-skipped')
    expect(await ledgerProblems()).toBe(clean)
  })

  it('moves everything matching the list filters, and says so when nothing is ticked', async () => {
    const other = (await prisma.party.create({ data: { businessId: biz, name: 'GPay Regular', type: 'CUSTOMER' } })).id
    const a = await payIn(await invoice(200, biz, other), 200)
    const b = await payIn(await invoice(300, biz, other), 300)
    const untouched = await payIn(await invoice(100), 100)
    await run(() => movePaymentsAction('in', form({ all: 'on', q: 'gpay', toMode: 'BANK' })))
    expect((await prisma.payment.findMany({ where: { id: { in: [a, b] } } })).every((p) => p.mode === 'BANK')).toBe(true)
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: untouched } })).mode).toBe('CASH')
    await run(() => movePaymentsAction('in', form({ toMode: 'BANK' })))
    expect(redirects.at(-1)).toContain('error=nothing-selected')
  })

  it('works for money paid to suppliers', async () => {
    const b = await bill(700)
    const r = await prisma.$transaction((tx) => recordPurchasePaymentTx(tx, b, { businessId: biz, date: D('2026-06-10'), amount: 700, mode: 'CASH' }))
    const id = r!.paymentId
    const before = await accountBalances(biz)
    await run(() => movePaymentsAction('out', form({ ids: [id], toMode: 'BANK' })))
    const after = await accountBalances(biz)
    expect(after.cash.minus(before.cash).toNumber()).toBe(700)
    expect(after.bank.minus(before.bank).toNumber()).toBe(-700)
    expect(await ledgerProblems()).toBe(clean)
  })
})
