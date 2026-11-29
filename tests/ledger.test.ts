import 'dotenv/config'
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

vi.mock('next/cache', () => ({ revalidatePath: () => {}, revalidateTag: () => {} }))
vi.mock('next/navigation', () => ({
  redirect: () => { throw new Error('NEXT_REDIRECT') },
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
}))

const ctx = { businessId: '' }
vi.mock('@/lib/tenant', () => ({
  requireBusiness: async () => ({
    userId: 'test-user', role: 'OWNER',
    business: { id: ctx.businessId, name: 'Ledger Biz', stateCode: '33', invoicePrefix: 'LG-', nonGstPrefix: 'LGN-', lockedThrough: null },
  }),
}))

const { prisma } = await import('@/lib/db')
const inv = await import('@/app/(app)/invoices/actions')
const pur = await import('@/app/(app)/purchases/actions')
const pay = await import('@/app/(app)/payments/actions')
const exp = await import('@/app/(app)/expenses/actions')
const cn = await import('@/app/(app)/credit-notes/actions')
const dn = await import('@/app/(app)/debit-notes/actions')
const items = await import('@/app/(app)/items/actions')
const parties = await import('@/app/(app)/parties/actions')
const loans = await import('@/app/(app)/loans/actions')
const cheques = await import('@/app/(app)/cheques/actions')
const accounts = await import('@/app/(app)/accounts/actions')
const { balanceSheet, profitAndLoss } = await import('@/lib/reports')
const { legacyBalanceSheet } = await import('@/lib/reports-legacy')
const { verifyLedger, rebuildLedger } = await import('@/lib/ledger')

const idle = { status: 'idle' } as const
async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try { return await fn() } catch (e) { if (e instanceof Error && e.message === 'NEXT_REDIRECT') return undefined; throw e }
}
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f }

let bizId = '', cash = '', itemX = '', custA = '', suppS = '', suppU = ''
const D = (day: number) => `2031-03-${String(day).padStart(2, '0')}`
const AS_OF = new Date('2031-06-01T00:00:00Z')
const lines = (rows: { itemId?: string; description?: string; qty: number; rate: number; gst?: number }[]) =>
  JSON.stringify(rows.map((r) => ({ itemId: r.itemId ?? '', description: r.description ?? 'X', hsnCode: '8414', qty: r.qty, unit: 'PCS', rate: r.rate, discountPct: 0, gstRatePct: r.gst ?? 18 })))

/** The ledger is exactly what the documents say, and the books balance and agree with the document-based figures. */
async function expectSound(label: string) {
  expect(await verifyLedger(bizId), `${label}: ledger differs from documents`).toEqual([])
  const bs = await balanceSheet(bizId, AS_OF)
  expect(bs.balanced, `${label}: balance sheet difference ${bs.difference}`).toBe(true)
  const old = await legacyBalanceSheet(bizId, AS_OF)
  for (const k of ['cash', 'bank', 'accountsReceivable', 'inventoryValue', 'accountsPayable', 'loansOutstanding', 'gstPayable', 'capital'] as const) {
    expect(bs[k].toNumber(), `${label}: ${k}`).toBeCloseTo(old[k].toNumber(), 2)
  }
  // The document-based figures leave out bill lines that are not stock items; the ledger expenses them
  const pl = await profitAndLoss(bizId, new Date('1970-01-01T00:00:00Z'), AS_OF)
  expect(bs.retainedEarnings.toNumber(), `${label}: retainedEarnings`).toBeCloseTo(old.retainedEarnings.minus(pl.otherPurchaseCosts).toNumber(), 2)
}

beforeAll(async () => {
  bizId = (await prisma.business.create({ data: { name: 'Ledger Biz', stateCode: '33', invoicePrefix: 'LG-', nonGstPrefix: 'LGN-' } })).id
  ctx.businessId = bizId
  await run(() => accounts.createAccountAction(idle, form({ name: 'Cash', type: 'CASH', openingBalance: '1000' })))
  cash = (await prisma.moneyAccount.findFirstOrThrow({ where: { businessId: bizId, name: 'Cash' } })).id
  await run(() => parties.createPartyAction(idle, form({ type: 'CUSTOMER', name: 'Cust A', stateCode: '33', openingBalance: '500' })))
  await run(() => parties.createPartyAction(idle, form({ type: 'SUPPLIER', name: 'Supp S', stateCode: '33', gstin: '33AAAAA0000A1Z9', openingBalance: '700' })))
  await run(() => parties.createPartyAction(idle, form({ type: 'SUPPLIER', name: 'Supp U', stateCode: '33' })))
  const find = async (name: string) => (await prisma.party.findFirstOrThrow({ where: { businessId: bizId, name } })).id
  custA = await find('Cust A'); suppS = await find('Supp S'); suppU = await find('Supp U')
  await run(() => items.createItemAction(idle, form({ name: 'X', hsnCode: '8414', barcode: '', unit: 'PCS', salePrice: '200', purchasePrice: '100', gstRatePct: '18', openingStock: '10', lowStockAt: '' })))
  itemX = (await prisma.item.findFirstOrThrow({ where: { businessId: bizId, name: 'X' } })).id
})
afterAll(async () => {
  await prisma.business.deleteMany({ where: { id: bizId } })
})

describe('the ledger follows every kind of change', () => {
  it('starts with the openings posted by the actions that created them', async () => {
    await expectSound('openings')
    const bs = await balanceSheet(bizId, AS_OF)
    expect(bs.cash.toNumber()).toBe(1000)
    expect(bs.accountsReceivable.toNumber()).toBe(500)
    expect(bs.accountsPayable.toNumber()).toBe(700)
    expect(bs.inventoryValue.toNumber()).toBe(1000)
  })

  it('changing an opening balance moves it', async () => {
    await run(() => accounts.setOpeningBalanceAction(form({ accountId: cash, openingBalance: '1500' })))
    await expectSound('account opening changed')
    expect((await balanceSheet(bizId, AS_OF)).cash.toNumber()).toBe(1500)
  })

  it('a bill line with no item is a cost of the period, not stock', async () => {
    await run(() => pur.createPurchaseAction(idle, form({ partyId: suppS, billNo: 'FREE-1', date: D(2), lines: lines([{ description: 'Carriage', qty: 1, rate: 250 }]) })))
    await expectSound('free-text purchase line')
    const pl = await profitAndLoss(bizId, new Date('2031-03-01T00:00:00Z'), new Date('2031-04-01T00:00:00Z'))
    expect(pl.otherPurchaseCosts.toNumber()).toBe(250)
  })

  it('a supplier gaining a GSTIN turns its bills\' GST from a cost into input credit', async () => {
    await run(() => pur.createPurchaseAction(idle, form({ partyId: suppU, billNo: 'U-1', date: D(3), lines: lines([{ itemId: itemX, qty: 5, rate: 100 }]) })))
    const range: [Date, Date] = [new Date('2031-03-01T00:00:00Z'), new Date('2031-04-01T00:00:00Z')]
    expect((await profitAndLoss(bizId, ...range)).ineligibleGst.toNumber()).toBe(90)
    await run(() => parties.updatePartyAction(suppU, idle, form({ type: 'SUPPLIER', name: 'Supp U', stateCode: '27', gstin: '27AAPFU0939F1ZV', openingBalance: '0' })))
    await expectSound('supplier registered')
    expect((await profitAndLoss(bizId, ...range)).ineligibleGst.toNumber()).toBe(0)
  })

  it('expenses: created, edited (new account amount and category) and deleted', async () => {
    await run(() => exp.createExpenseAction(idle, form({ date: D(4), category: 'Rent', amount: '1180', gstAmt: '180', mode: 'CASH' })))
    await expectSound('expense created')
    const e = await prisma.expense.findFirstOrThrow({ where: { businessId: bizId } })
    await run(() => exp.updateExpenseAction(e.id, idle, form({ date: D(5), category: 'Repairs', amount: '600', gstAmt: '0', mode: 'CASH' })))
    await expectSound('expense edited')
    await run(() => exp.deleteExpenseAction(form({ expenseId: e.id })))
    await expectSound('expense deleted')
    expect(await prisma.journalEntry.count({ where: { businessId: bizId, sourceType: 'EXPENSE' } })).toBe(0)
  })

  it('a payment and its deletion; a bounced cheque', async () => {
    await run(() => inv.createInvoiceAction(idle, form({ partyId: custA, date: D(6), placeOfSupplyState: '33', isGst: 'true', lines: lines([{ itemId: itemX, qty: 2, rate: 200 }]) })))
    await run(() => pay.createPaymentAction(idle, form({ partyId: custA, amount: '300', date: D(7), mode: 'CASH', autoAllocate: '1' })))
    await run(() => pay.createPaymentAction(idle, form({ partyId: custA, amount: '200', date: D(7), mode: 'CHEQUE', reference: '555' })))
    await expectSound('payments')
    const [cashPay, chq] = [
      await prisma.payment.findFirstOrThrow({ where: { businessId: bizId, mode: 'CASH' } }),
      await prisma.payment.findFirstOrThrow({ where: { businessId: bizId, mode: 'CHEQUE' } }),
    ]
    await run(() => cheques.chequeStatusAction(form({ paymentId: chq.id, status: 'CLEARED' })))
    await expectSound('cheque cleared')
    await run(() => pay.deletePaymentAction(form({ id: cashPay.id })))
    await expectSound('payment deleted')
    // A second cheque that bounces is removed from the books entirely
    await run(() => pay.createPaymentAction(idle, form({ partyId: custA, amount: '100', date: D(8), mode: 'CHEQUE', reference: '556' })))
    const bad = await prisma.payment.findFirstOrThrow({ where: { businessId: bizId, reference: '556' } })
    await run(() => cheques.chequeStatusAction(form({ paymentId: bad.id, status: 'BOUNCED' })))
    await expectSound('cheque bounced')
    expect(await prisma.journalEntry.count({ where: { businessId: bizId, sourceType: 'PAYMENT', sourceId: bad.id } })).toBe(0)
  })

  it('credit and debit notes: created, then deleted with their stock', async () => {
    await run(() => cn.createCreditNoteAction(idle, form({ partyId: custA, date: D(9), placeOfSupplyState: '33', isGst: 'true', lines: lines([{ itemId: itemX, qty: 1, rate: 200 }]) })))
    await run(() => dn.createDebitNoteAction(idle, form({ partyId: suppS, date: D(9), placeOfSupplyState: '33', isGst: 'true', lines: lines([{ itemId: itemX, qty: 1, rate: 100 }]) })))
    await expectSound('notes created')
    const note = await prisma.creditNote.findFirstOrThrow({ where: { businessId: bizId } })
    const debit = await prisma.debitNote.findFirstOrThrow({ where: { businessId: bizId } })
    await run(() => cn.deleteCreditNoteAction(form({ creditNoteId: note.id })))
    await run(() => dn.deleteDebitNoteAction(form({ debitNoteId: debit.id })))
    await expectSound('notes deleted')
  })

  it('loans: disbursed, repaid (EMI and interest) and deleted', async () => {
    await run(() => loans.createLoanAction(idle, form({ lenderName: 'Bank X', principalAmt: '10000', interestRate: '12', disbursalDate: D(10), maturityDate: '', emiAmt: '', notes: '' })))
    const loan = await prisma.loan.findFirstOrThrow({ where: { businessId: bizId } })
    await run(() => loans.recordLoanPaymentAction(idle, form({ loanId: loan.id, date: D(11), amount: '1000', type: 'EMI', mode: 'BANK' })))
    await run(() => loans.recordLoanPaymentAction(idle, form({ loanId: loan.id, date: D(11), amount: '100', type: 'INTEREST', mode: 'BANK' })))
    await expectSound('loan')
    expect((await balanceSheet(bizId, AS_OF)).loansOutstanding.toNumber()).toBe(9000)
    await run(() => loans.deleteLoanAction(form({ loanId: loan.id })))
    await expectSound('loan deleted')
    expect(await prisma.journalEntry.count({ where: { businessId: bizId, sourceType: { in: ['LOAN', 'LOAN_PAYMENT'] } } })).toBe(0)
  })

  it('deleting an item takes its opening stock out of the books; deleting a party its opening balance', async () => {
    await run(() => items.createItemAction(idle, form({ name: 'Y', hsnCode: '', barcode: '', unit: 'PCS', salePrice: '50', purchasePrice: '20', gstRatePct: '18', openingStock: '4', lowStockAt: '' })))
    await run(() => parties.createPartyAction(idle, form({ type: 'CUSTOMER', name: 'Temp', stateCode: '33', openingBalance: '123' })))
    await expectSound('before deleting')
    const y = await prisma.item.findFirstOrThrow({ where: { businessId: bizId, name: 'Y' } })
    const temp = await prisma.party.findFirstOrThrow({ where: { businessId: bizId, name: 'Temp' } })
    await run(() => items.deleteItemAction(form({ itemId: y.id })))
    await run(() => parties.deletePartyAction(form({ partyId: temp.id })))
    await expectSound('after deleting')
  })

  it('rebuilding is idempotent: the same entries, still sound', async () => {
    const before = await prisma.journalEntry.count({ where: { businessId: bizId } })
    expect((await rebuildLedger(bizId)).entries).toBe(before)
    expect((await rebuildLedger(bizId)).entries).toBe(before)
    await expectSound('rebuilt')
  })
})
