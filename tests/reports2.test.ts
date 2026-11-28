import 'dotenv/config'
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

vi.mock('next/cache', () => ({ revalidatePath: () => {}, revalidateTag: () => {} }))
vi.mock('next/navigation', () => ({
  redirect: () => { throw new Error('NEXT_REDIRECT') },
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
}))

const ctx = { businessId: '', role: 'OWNER' as 'OWNER' | 'STAFF' }
vi.mock('@/lib/tenant', () => ({
  requireBusiness: async () => ({
    userId: 'test-user', role: ctx.role,
    business: { id: ctx.businessId, name: 'R2 Biz', stateCode: '33', invoicePrefix: 'R2-', nonGstPrefix: 'R2N-', lockedThrough: null },
  }),
}))

const { prisma } = await import('@/lib/db')
const inv = await import('@/app/(app)/invoices/actions')
const pay = await import('@/app/(app)/payments/actions')
const items = await import('@/app/(app)/items/actions')
const cn = await import('@/app/(app)/credit-notes/actions')
const accountsActions = await import('@/app/(app)/accounts/actions')
const cheques = await import('@/app/(app)/cheques/actions')
const { customerAgeing } = await import('@/lib/ageing')
const { salesMargins } = await import('@/lib/margins')
const { accountBalances, accountLedger } = await import('@/lib/accounts')

const idle = { status: 'idle' } as const
async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try { return await fn() } catch (e) { if (e instanceof Error && e.message === 'NEXT_REDIRECT') return undefined; throw e }
}
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f }
const num = (d: { toString(): string } | null) => Number(d?.toString() ?? 0)

let bizId = '', custA = '', custB = '', itemP = '', itemQ = ''
const lines = (list: { item: string; qty: number; rate: number }[]) =>
  JSON.stringify(list.map((l) => ({ itemId: l.item, description: 'goods', qty: l.qty, unit: 'PCS', rate: l.rate, discountPct: 0, gstRatePct: 0 })))
const sell = (party: string, date: string, list: { item: string; qty: number; rate: number }[]) =>
  run(() => inv.createInvoiceAction(idle, form({ partyId: party, date, placeOfSupplyState: '33', isGst: 'false', lines: lines(list) })))

beforeAll(async () => {
  bizId = (await prisma.business.create({ data: { name: 'R2 Biz', stateCode: '33', invoicePrefix: 'R2-', nonGstPrefix: 'R2N-' } })).id
  ctx.businessId = bizId
  await prisma.moneyAccount.create({ data: { businessId: bizId, name: 'Cash', type: 'CASH' } })
  custA = (await prisma.party.create({ data: { businessId: bizId, name: 'Cust A', type: 'CUSTOMER', stateCode: '33', openingBalance: '700' } })).id
  custB = (await prisma.party.create({ data: { businessId: bizId, name: 'Cust B', type: 'CUSTOMER', stateCode: '33' } })).id
  const mk = async (name: string, cost: string, qty: string) => {
    await run(() => items.createItemAction(idle, form({ name, hsnCode: '', barcode: '', unit: 'PCS', salePrice: '100', purchasePrice: cost, gstRatePct: '0', openingStock: qty, lowStockAt: '' })))
    return (await prisma.item.findFirstOrThrow({ where: { businessId: bizId, name } })).id
  }
  itemP = await mk('P', '60', '100') // cost 60
  itemQ = await mk('Q', '10', '100') // cost 10
})
afterAll(async () => {
  await prisma.business.deleteMany({ where: { id: bizId } })
})

describe('margins', () => {
  it('profit by item and by customer uses what the goods cost when sold', async () => {
    await sell(custA, '2030-05-02', [{ item: itemP, qty: 5, rate: 100 }, { item: itemQ, qty: 10, rate: 30 }]) // P: 500 rev, 300 cost. Q: 300 rev, 100 cost
    await sell(custB, '2030-05-03', [{ item: itemP, qty: 2, rate: 90 }]) // 180 rev, 120 cost
    await sell(custB, '2030-06-01', [{ item: itemP, qty: 1, rate: 100 }]) // outside the range below

    const from = new Date('2030-05-01T00:00:00Z'), to = new Date('2030-06-01T00:00:00Z')
    const byItem = await salesMargins(bizId, from, to, 'item')
    const p = byItem.find((r) => r.name === 'P')!, q = byItem.find((r) => r.name === 'Q')!
    expect([p.qty.toNumber(), p.revenue.toNumber(), p.cost.toNumber(), p.profit.toNumber()]).toEqual([7, 680, 420, 260])
    expect(p.marginPct).toBeCloseTo((260 / 680) * 100, 4)
    expect([q.revenue.toNumber(), q.cost.toNumber(), q.profit.toNumber()]).toEqual([300, 100, 200])

    const byCustomer = await salesMargins(bizId, from, to, 'customer')
    const a = byCustomer.find((r) => r.name === 'Cust A')!, b = byCustomer.find((r) => r.name === 'Cust B')!
    expect([a.revenue.toNumber(), a.cost.toNumber()]).toEqual([800, 400])
    expect([b.revenue.toNumber(), b.cost.toNumber()]).toEqual([180, 120])
  })

  it('groups profit by item category', async () => {
    await prisma.item.update({ where: { id: itemP }, data: { category: 'Fans' } })
    await prisma.item.update({ where: { id: itemQ }, data: { category: 'Lights' } })
    const rows = await salesMargins(bizId, new Date('2030-05-01T00:00:00Z'), new Date('2030-06-01T00:00:00Z'), 'category')
    const fans = rows.find((r) => r.name === 'Fans')!, lights = rows.find((r) => r.name === 'Lights')!
    expect([fans.revenue.toNumber(), fans.cost.toNumber()]).toEqual([680, 420])
    expect([lights.revenue.toNumber(), lights.cost.toNumber()]).toEqual([300, 100])
    await prisma.item.updateMany({ where: { businessId: bizId }, data: { category: null } })
  })

  it('returns reduce both revenue and cost; a cancelled sale disappears from both', async () => {
    await run(() => cn.createCreditNoteAction(idle, form({ partyId: custA, date: '2030-05-04', placeOfSupplyState: '33', isGst: 'false', lines: lines([{ item: itemP, qty: 1, rate: 100 }]) })))
    const inv2 = await sell(custB, '2030-05-05', [{ item: itemQ, qty: 4, rate: 50 }])
    void inv2
    const cancelled = await prisma.invoice.findFirstOrThrow({ where: { businessId: bizId, date: new Date('2030-05-05T00:00:00Z') } })
    await run(() => inv.deleteInvoiceAction(form({ invoiceId: cancelled.id })))

    const from = new Date('2030-05-01T00:00:00Z'), to = new Date('2030-06-01T00:00:00Z')
    const p = (await salesMargins(bizId, from, to, 'item')).find((r) => r.name === 'P')!
    // 7 sold, 1 returned: revenue 680 - 100, cost 420 - 60 (the return comes back at average cost)
    expect([p.qty.toNumber(), p.revenue.toNumber(), p.cost.toNumber()]).toEqual([6, 580, 360])
    const q = (await salesMargins(bizId, from, to, 'item')).find((r) => r.name === 'Q')!
    expect(q.revenue.toNumber()).toBe(300) // the cancelled Q sale left no trace
    expect(q.cost.toNumber()).toBe(100)
  })
})

describe('customer ageing', () => {
  it('buckets unpaid invoices by age, keeps the opening balance apart, and shows credits', async () => {
    const today = new Date('2030-08-01T00:00:00Z')
    // Ages from 1 Aug 2030: 2030-07-20 = 12 days, 2030-06-20 = 42 days, 2030-04-01 = 122 days
    await sell(custB, '2030-07-20', [{ item: itemQ, qty: 1, rate: 100 }])
    await sell(custB, '2030-06-20', [{ item: itemQ, qty: 1, rate: 200 }])
    await sell(custB, '2030-04-01', [{ item: itemQ, qty: 1, rate: 400 }])
    const b = (await customerAgeing(bizId, today)).find((r) => r.name === 'Cust B')!
    // Cust B also has two invoices from the margins tests: 180 on 3 May (90 days) and 100 on 1 June (61 days)
    expect(b.days0to30.toNumber()).toBe(100)
    expect(b.days31to60.toNumber()).toBe(200)
    expect(b.over60.toNumber()).toBe(400 + 180 + 100)
    expect(b.total.toNumber()).toBe(100 + 200 + 400 + 180 + 100)
    expect(b.credits.toNumber()).toBe(0)

    // Cust A: the opening balance 700 stays in its own column; the unpaid May invoice is over 60 days
    const a = (await customerAgeing(bizId, today)).find((r) => r.name === 'Cust A')!
    expect(a.opening.toNumber()).toBe(700)

    // An advance payment is a credit, and the total nets it off
    await run(() => pay.createPaymentAction(idle, form({ partyId: custB, amount: '2000', date: '2030-07-25', mode: 'CASH' })))
    const after = (await customerAgeing(bizId, today)).find((r) => r.name === 'Cust B')!
    expect(after.total.toNumber()).toBe(980 - 2000)
    expect(after.credits.toNumber()).toBe(-2000) // the payment was not applied to an invoice, so it is a credit
    expect(after.days0to30.plus(after.days31to60).plus(after.over60).toNumber()).toBe(980)
  })
})

describe('accounts and cheques', () => {
  it('balances follow payments, moves and cheque clearing; the cash book lists them', async () => {
    const acc = await prisma.moneyAccount.findMany({ where: { businessId: bizId } })
    const cash = acc.find((a) => a.type === 'CASH')!
    const before = (await accountBalances(bizId)).cash.toNumber()

    // A cheque from a customer: not in any account until it clears
    await run(() => pay.createPaymentAction(idle, form({ partyId: custA, amount: '350', date: '2030-09-01', mode: 'CHEQUE', reference: '778899' })))
    const chq = await prisma.payment.findFirstOrThrow({ where: { businessId: bizId, mode: 'CHEQUE' } })
    expect(chq.chequeStatus).toBe('RECEIVED')
    let s = await accountBalances(bizId)
    expect(s.chequesInHand.toNumber()).toBe(350)
    expect(s.bank.toNumber()).toBe(0)

    await run(() => cheques.chequeStatusAction(form({ paymentId: chq.id, status: 'DEPOSITED' })))
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: chq.id } })).chequeStatus).toBe('DEPOSITED')
    await run(() => cheques.chequeStatusAction(form({ paymentId: chq.id, status: 'CLEARED' })))
    s = await accountBalances(bizId)
    expect(s.chequesInHand.toNumber()).toBe(0)
    expect(s.bank.toNumber()).toBe(350)

    // Move 100 of cash into the bank
    const bank = (await prisma.moneyAccount.findFirstOrThrow({ where: { businessId: bizId, type: 'BANK' } })).id
    expect((await accountsActions.transferMoneyAction(idle, form({ fromAccountId: cash.id, toAccountId: bank, amount: '100', date: '2030-09-02' }))).status).toBe('success')
    s = await accountBalances(bizId)
    expect(s.cash.toNumber()).toBe(before - 100)
    expect(s.bank.toNumber()).toBe(450)

    const ledger = await accountLedger(bizId, bank, new Date('2030-09-01T00:00:00Z'), new Date('2030-10-01T00:00:00Z'))
    expect(ledger!.opening.toNumber()).toBe(0)
    expect(ledger!.rows.map((r) => [r.kind, r.received.toNumber(), r.paid.toNumber()])).toEqual([
      ['Money in', 350, 0],
      ['Transfer in', 100, 0],
    ])
  })

  it('a bounced cheque disappears and the invoice it paid is due again', async () => {
    const invoiceNo = await sell(custA, '2030-09-05', [{ item: itemQ, qty: 1, rate: 500 }])
    void invoiceNo
    const invoice = await prisma.invoice.findFirstOrThrow({ where: { businessId: bizId, partyId: custA, date: new Date('2030-09-05T00:00:00Z') } })
    await inv.recordPaymentAction(idle, form({ invoiceId: invoice.id, amount: '500', date: '2030-09-06', mode: 'CHEQUE', reference: 'B-1' }))
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } })).status).toBe('PAID')
    const chq = await prisma.payment.findFirstOrThrow({ where: { businessId: bizId, reference: 'B-1' } })
    await run(() => cheques.chequeStatusAction(form({ paymentId: chq.id, status: 'BOUNCED' })))
    const after = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } })
    expect(after.status).toBe('UNPAID')
    expect(num(after.amountPaid)).toBe(0)
    expect(await prisma.payment.count({ where: { id: chq.id } })).toBe(0)
    expect(await prisma.auditLog.count({ where: { businessId: bizId, action: 'cheque.bounced' } })).toBe(1)
  })

  it('cannot move money to the same account, create a duplicate account, or be done by staff', async () => {
    const cash = (await prisma.moneyAccount.findFirstOrThrow({ where: { businessId: bizId, type: 'CASH' } })).id
    expect((await accountsActions.transferMoneyAction(idle, form({ fromAccountId: cash, toAccountId: cash, amount: '5', date: '2030-09-02' }))).status).toBe('error')
    expect((await accountsActions.createAccountAction(idle, form({ name: 'Cash', type: 'CASH' }))).status).toBe('error')
    ctx.role = 'STAFF'
    const before = await prisma.accountTransfer.count({ where: { businessId: bizId } })
    await run(() => accountsActions.transferMoneyAction(idle, form({ fromAccountId: cash, toAccountId: cash, amount: '5', date: '2030-09-02' })))
    expect(await prisma.accountTransfer.count({ where: { businessId: bizId } })).toBe(before)
    ctx.role = 'OWNER'
  })
})
