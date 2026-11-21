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
      name: 'Expense Test Biz',
      stateCode: '33',
      invoicePrefix: 'ET-',
      nonGstPrefix: 'ETB-',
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
const { createExpenseAction, deleteExpenseAction } = await import('@/app/(app)/expenses/actions')

async function run(fn: () => Promise<unknown>) {
  try { await fn() } catch (e: unknown) {
    if (e instanceof Error && e.message === 'NEXT_REDIRECT') return
    throw e
  }
}

function makeForm(amount: string, category = 'Rent') {
  const form = new FormData()
  form.set('date', '2024-04-01')
  form.set('amount', amount)
  form.set('category', category)
  form.set('mode', 'CASH')
  return form
}

let bizId: string
let otherBizId: string

beforeAll(async () => {
  const biz = await prisma.business.create({
    data: { name: 'Expense Test Biz', stateCode: '33', invoicePrefix: 'ET-', nonGstPrefix: 'ETB-' },
  })
  bizId = biz.id
  tenant.businessId = bizId

  const otherBiz = await prisma.business.create({
    data: { name: 'Other Expense Biz', stateCode: '33', invoicePrefix: 'OET-', nonGstPrefix: 'OETB-' },
  })
  otherBizId = otherBiz.id
})

afterAll(async () => {
  await prisma.business.deleteMany({ where: { id: { in: [bizId, otherBizId] } } })
  await prisma.$disconnect()
})

describe('Expenses', () => {
  it('creates an expense scoped to the business', async () => {
    await run(() => createExpenseAction({ status: 'idle' }, makeForm('5000', 'Rent')))

    const expense = await prisma.expense.findFirst({
      where: { businessId: bizId, category: 'Rent' },
    })
    expect(expense).not.toBeNull()
    expect(Number(expense!.amount)).toBe(5000)
    expect(expense!.businessId).toBe(bizId)
  })

  it('rejects a zero amount', async () => {
    const result = await createExpenseAction({ status: 'idle' }, makeForm('0'))
    expect(result.status).toBe('error')
  })

  it('rejects a blank category', async () => {
    const result = await createExpenseAction({ status: 'idle' }, makeForm('100', ''))
    expect(result.status).toBe('error')
  })

  it("can't delete another business's expense", async () => {
    // Create expense in other biz
    const otherExpense = await prisma.expense.create({
      data: {
        businessId: otherBizId,
        date: new Date('2024-04-01'),
        category: 'Rent',
        amount: '1000',
        mode: 'CASH',
      },
    })

    const form = new FormData()
    form.set('expenseId', otherExpense.id)
    await run(() => deleteExpenseAction(form))

    // Should still exist (deleteMany with wrong businessId is a no-op)
    const still = await prisma.expense.findUnique({ where: { id: otherExpense.id } })
    expect(still).not.toBeNull()
  })

  it('deletes its own expense', async () => {
    const expense = await prisma.expense.findFirst({ where: { businessId: bizId } })
    expect(expense).not.toBeNull()

    const form = new FormData()
    form.set('expenseId', expense!.id)
    await run(() => deleteExpenseAction(form))

    const gone = await prisma.expense.findUnique({ where: { id: expense!.id } })
    expect(gone).toBeNull()
  })
})
