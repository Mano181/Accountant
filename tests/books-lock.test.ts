import 'dotenv/config'
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'

vi.mock('next/cache', () => ({ revalidatePath: () => {}, revalidateTag: () => {} }))
const redirects: string[] = []
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { redirects.push(url); throw new Error('NEXT_REDIRECT') },
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
}))

const ctx = { businessId: '', lockedThrough: null as Date | null }
vi.mock('@/lib/tenant', () => ({
  requireBusiness: async () => ({
    userId: 'test-user', role: 'OWNER',
    business: { id: ctx.businessId, name: 'Books Lock Biz', stateCode: '33', lockedThrough: ctx.lockedThrough },
  }),
}))

const { prisma } = await import('@/lib/db')
const exp = await import('@/app/(app)/expenses/actions')
const loans = await import('@/app/(app)/loans/actions')
const payIn = await import('@/app/(app)/payments/actions')
const payOut = await import('@/app/(app)/payment-outs/actions')
const cheques = await import('@/app/(app)/cheques/actions')
const { verifyLedger } = await import('@/lib/ledger')

const idle = { status: 'idle' } as const
async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try { return await fn() } catch (e) { if (e instanceof Error && e.message === 'NEXT_REDIRECT') return undefined; throw e }
}
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f }

const LOCK = new Date('2031-05-31T00:00:00Z')
const IN_LOCK = '2031-05-20'
const ON_LOCK_DATE = '2031-05-31'
const AFTER_LOCK = '2031-06-05'

let bizId = '', customer = '', supplier = ''

/** Runs an action with the books unlocked, to set up records dated inside the lock. */
async function unlocked(fn: () => Promise<unknown>) {
  ctx.lockedThrough = null
  await run(fn)
  ctx.lockedThrough = LOCK
}
async function expectRefused(fn: () => Promise<unknown>) {
  const r = await run(fn)
  expect(r).toMatchObject({ status: 'error', message: expect.stringMatching(/Books are locked up to/) })
}

const expense = (date: string, amount = '500') => form({ date, category: 'Rent', amount, gstAmt: '0', mode: 'CASH' })
const loan = (disbursalDate: string) =>
  form({ lenderName: 'Bank X', principalAmt: '10000', interestRate: '12', disbursalDate, maturityDate: '', emiAmt: '', notes: '' })
const loanPayment = (loanId: string, date: string) => form({ loanId, date, amount: '1000', type: 'EMI', mode: 'BANK' })

beforeAll(async () => {
  bizId = (await prisma.business.create({ data: { name: 'Books Lock Biz', stateCode: '33' } })).id
  ctx.businessId = bizId
  customer = (await prisma.party.create({ data: { businessId: bizId, name: 'Lock Cust', type: 'CUSTOMER', stateCode: '33' } })).id
  supplier = (await prisma.party.create({ data: { businessId: bizId, name: 'Lock Supp', type: 'SUPPLIER', stateCode: '33' } })).id
})
beforeEach(async () => {
  await prisma.expense.deleteMany({ where: { businessId: bizId } })
  await prisma.loan.deleteMany({ where: { businessId: bizId } })
  await prisma.payment.deleteMany({ where: { businessId: bizId } })
  await prisma.purchasePayment.deleteMany({ where: { businessId: bizId } })
  await prisma.journalEntry.deleteMany({ where: { businessId: bizId } })
  redirects.length = 0
  ctx.lockedThrough = LOCK
})
afterAll(async () => { await prisma.business.deleteMany({ where: { id: bizId } }) })

describe('expenses in a locked period', () => {
  it('refuses a new expense inside the lock, on the lock date included', async () => {
    await expectRefused(() => exp.createExpenseAction(idle, expense(IN_LOCK)))
    await expectRefused(() => exp.createExpenseAction(idle, expense(ON_LOCK_DATE)))
    expect(await prisma.expense.count({ where: { businessId: bizId } })).toBe(0)
  })

  it('refuses an edit of a locked expense, and an edit that moves one into the lock', async () => {
    await unlocked(() => exp.createExpenseAction(idle, expense(IN_LOCK)))
    const locked = await prisma.expense.findFirstOrThrow({ where: { businessId: bizId } })
    await expectRefused(() => exp.updateExpenseAction(locked.id, idle, expense(AFTER_LOCK, '900')))
    expect(await prisma.expense.findUniqueOrThrow({ where: { id: locked.id } })).toEqual(locked)

    await run(() => exp.createExpenseAction(idle, expense(AFTER_LOCK)))
    const open = await prisma.expense.findFirstOrThrow({ where: { businessId: bizId, id: { not: locked.id } } })
    await expectRefused(() => exp.updateExpenseAction(open.id, idle, expense(IN_LOCK, '900')))
    expect(await prisma.expense.findUniqueOrThrow({ where: { id: open.id } })).toEqual(open)
  })

  it('refuses to delete a locked expense', async () => {
    await unlocked(() => exp.createExpenseAction(idle, expense(IN_LOCK)))
    const e = await prisma.expense.findFirstOrThrow({ where: { businessId: bizId } })
    await run(() => exp.deleteExpenseAction(form({ expenseId: e.id })))
    expect(redirects.at(-1)).toBe(`/expenses/${e.id}?error=period-locked`)
    expect(await prisma.expense.count({ where: { id: e.id } })).toBe(1)
    expect(await verifyLedger(bizId)).toEqual([])
  })

  it('allows all three after the lock', async () => {
    await run(() => exp.createExpenseAction(idle, expense(AFTER_LOCK)))
    const e = await prisma.expense.findFirstOrThrow({ where: { businessId: bizId } })
    await run(() => exp.updateExpenseAction(e.id, idle, expense(AFTER_LOCK, '900')))
    expect(Number((await prisma.expense.findUniqueOrThrow({ where: { id: e.id } })).amount)).toBe(900)
    await run(() => exp.deleteExpenseAction(form({ expenseId: e.id })))
    expect(await prisma.expense.count({ where: { businessId: bizId } })).toBe(0)
    expect(await verifyLedger(bizId)).toEqual([])
  })
})

describe('loans in a locked period', () => {
  it('refuses a new loan disbursed inside the lock', async () => {
    await expectRefused(() => loans.createLoanAction(idle, loan(IN_LOCK)))
    await expectRefused(() => loans.createLoanAction(idle, loan(ON_LOCK_DATE)))
    expect(await prisma.loan.count({ where: { businessId: bizId } })).toBe(0)
  })

  it('refuses a repayment dated inside the lock, and allows one after it on an older loan', async () => {
    await unlocked(() => loans.createLoanAction(idle, loan(IN_LOCK)))
    const l = await prisma.loan.findFirstOrThrow({ where: { businessId: bizId } })
    await expectRefused(() => loans.recordLoanPaymentAction(idle, loanPayment(l.id, IN_LOCK)))
    expect(await prisma.loanPayment.count({ where: { loanId: l.id } })).toBe(0)

    const r = await run(() => loans.recordLoanPaymentAction(idle, loanPayment(l.id, AFTER_LOCK)))
    expect(r?.status).toBe('success')
    expect(await verifyLedger(bizId)).toEqual([])
  })

  it('refuses to delete a loan disbursed inside the lock', async () => {
    await unlocked(() => loans.createLoanAction(idle, loan(IN_LOCK)))
    const l = await prisma.loan.findFirstOrThrow({ where: { businessId: bizId } })
    await run(() => loans.deleteLoanAction(form({ loanId: l.id })))
    expect(redirects.at(-1)).toBe(`/loans/${l.id}?error=period-locked`)
    expect(await prisma.loan.count({ where: { id: l.id } })).toBe(1)
    expect(await verifyLedger(bizId)).toEqual([])
  })

  it('refuses to delete a loan whose repayment is inside the lock, even if the loan is dated after it', async () => {
    await unlocked(async () => {
      await run(() => loans.createLoanAction(idle, loan(AFTER_LOCK)))
      const l = await prisma.loan.findFirstOrThrow({ where: { businessId: bizId } })
      await loans.recordLoanPaymentAction(idle, loanPayment(l.id, IN_LOCK))
    })
    const l = await prisma.loan.findFirstOrThrow({ where: { businessId: bizId } })
    await run(() => loans.deleteLoanAction(form({ loanId: l.id })))
    expect(redirects.at(-1)).toBe(`/loans/${l.id}?error=period-locked`)
    expect(await prisma.loanPayment.count({ where: { loanId: l.id } })).toBe(1)
  })

  it('allows a loan after the lock to be created and deleted', async () => {
    await run(() => loans.createLoanAction(idle, loan(AFTER_LOCK)))
    const l = await prisma.loan.findFirstOrThrow({ where: { businessId: bizId } })
    await run(() => loans.deleteLoanAction(form({ loanId: l.id })))
    expect(await prisma.loan.count({ where: { businessId: bizId } })).toBe(0)
    expect(await verifyLedger(bizId)).toEqual([])
  })
})

describe('deleting payments in a locked period', () => {
  it('refuses a customer payment inside the lock and allows one after it', async () => {
    const pay = (date: string) => form({ partyId: customer, date, amount: '400', mode: 'CASH' })
    await unlocked(() => payIn.createPaymentAction(idle, pay(IN_LOCK)))
    const locked = await prisma.payment.findFirstOrThrow({ where: { businessId: bizId } })
    await run(() => payIn.deletePaymentAction(form({ id: locked.id })))
    expect(redirects.at(-1)).toBe('/payments?error=period-locked')
    expect(await prisma.payment.count({ where: { id: locked.id } })).toBe(1)

    await run(() => payIn.createPaymentAction(idle, pay(AFTER_LOCK)))
    const open = await prisma.payment.findFirstOrThrow({ where: { businessId: bizId, id: { not: locked.id } } })
    await run(() => payIn.deletePaymentAction(form({ id: open.id })))
    expect(redirects.at(-1)).toBe('/payments')
    expect(await prisma.payment.count({ where: { id: open.id } })).toBe(0)
    expect(await verifyLedger(bizId)).toEqual([])
  })

  it('refuses a supplier payment inside the lock and allows one after it', async () => {
    const pay = (date: string) => form({ partyId: supplier, date, amount: '400', mode: 'CASH' })
    await unlocked(() => payOut.createPurchasePaymentAction(idle, pay(IN_LOCK)))
    const locked = await prisma.purchasePayment.findFirstOrThrow({ where: { businessId: bizId } })
    await run(() => payOut.deletePurchasePaymentAction(form({ id: locked.id })))
    expect(redirects.at(-1)).toBe('/payment-outs?error=period-locked')
    expect(await prisma.purchasePayment.count({ where: { id: locked.id } })).toBe(1)

    await run(() => payOut.createPurchasePaymentAction(idle, pay(AFTER_LOCK)))
    const open = await prisma.purchasePayment.findFirstOrThrow({ where: { businessId: bizId, id: { not: locked.id } } })
    await run(() => payOut.deletePurchasePaymentAction(form({ id: open.id })))
    expect(redirects.at(-1)).toBe('/payment-outs')
    expect(await prisma.purchasePayment.count({ where: { id: open.id } })).toBe(0)
    expect(await verifyLedger(bizId)).toEqual([])
  })
})

describe('cheques dated in a locked period', () => {
  const received = (date: string) => form({ partyId: customer, date, amount: '400', mode: 'CHEQUE', reference: '000123' })
  const issued = (date: string) => form({ partyId: supplier, date, amount: '400', mode: 'CHEQUE', reference: '000456' })
  const setStatus = (paymentId: string, status: string) => run(() => cheques.chequeStatusAction(form({ paymentId, status })))

  it('can be marked deposited (the ledger does not change), but not cleared or bounced', async () => {
    await unlocked(() => payIn.createPaymentAction(idle, received(IN_LOCK)))
    const c = await prisma.payment.findFirstOrThrow({ where: { businessId: bizId } })
    await setStatus(c.id, 'DEPOSITED')
    expect(redirects.at(-1)).toBe('/cheques?success=cheque-deposited')

    for (const status of ['CLEARED', 'BOUNCED']) {
      await setStatus(c.id, status)
      expect(redirects.at(-1)).toBe('/cheques?error=period-locked')
      expect((await prisma.payment.findUniqueOrThrow({ where: { id: c.id } })).chequeStatus).toBe('DEPOSITED')
    }
    expect(await verifyLedger(bizId)).toEqual([])
  })

  it('refuses to clear a cheque issued to a supplier', async () => {
    await unlocked(() => payOut.createPurchasePaymentAction(idle, issued(IN_LOCK)))
    const c = await prisma.purchasePayment.findFirstOrThrow({ where: { businessId: bizId } })
    await run(() => cheques.issuedChequeClearedAction(form({ paymentId: c.id })))
    expect(redirects.at(-1)).toBe('/cheques?error=period-locked')
    expect((await prisma.purchasePayment.findUniqueOrThrow({ where: { id: c.id } })).chequeStatus).toBe('ISSUED')
    expect(await verifyLedger(bizId)).toEqual([])
  })

  it('clears and bounces cheques dated after the lock', async () => {
    await run(() => payIn.createPaymentAction(idle, received(AFTER_LOCK)))
    const a = await prisma.payment.findFirstOrThrow({ where: { businessId: bizId } })
    await setStatus(a.id, 'CLEARED')
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: a.id } })).chequeStatus).toBe('CLEARED')

    await run(() => payIn.createPaymentAction(idle, received(AFTER_LOCK)))
    const b = await prisma.payment.findFirstOrThrow({ where: { businessId: bizId, id: { not: a.id } } })
    await setStatus(b.id, 'BOUNCED')
    expect(await prisma.payment.count({ where: { id: b.id } })).toBe(0)

    await run(() => payOut.createPurchasePaymentAction(idle, issued(AFTER_LOCK)))
    const c = await prisma.purchasePayment.findFirstOrThrow({ where: { businessId: bizId } })
    await run(() => cheques.issuedChequeClearedAction(form({ paymentId: c.id })))
    expect((await prisma.purchasePayment.findUniqueOrThrow({ where: { id: c.id } })).chequeStatus).toBe('CLEARED')
    expect(await verifyLedger(bizId)).toEqual([])
  })
})
