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
    business: { id: ctx.businessId, name: 'Voucher Biz', stateCode: '33', invoicePrefix: 'VB-', nonGstPrefix: 'VBN-', lockedThrough: null },
  }),
}))

const { prisma } = await import('@/lib/db')
const inv = await import('@/app/(app)/invoices/actions')
const pur = await import('@/app/(app)/purchases/actions')
const payOut = await import('@/app/(app)/payment-outs/actions')
const exp = await import('@/app/(app)/expenses/actions')
const items = await import('@/app/(app)/items/actions')
const parties = await import('@/app/(app)/parties/actions')
const accounts = await import('@/app/(app)/accounts/actions')
const vouchers = await import('@/app/(app)/vouchers/actions')
const assets = await import('@/app/(app)/assets/actions')
const cheques = await import('@/app/(app)/cheques/actions')
const { balanceSheet, profitAndLoss } = await import('@/lib/reports')
const { accountBalances } = await import('@/lib/accounts')
const { verifyLedger } = await import('@/lib/ledger')
const { partyBalances, cashFlow, periodTrialBalance } = await import('@/lib/ledger-reports')
const { partyOutstanding, supplierOutstanding } = await import('@/lib/balances')
const { computeGstr3b } = await import('@/lib/gstr3b')

const idle = { status: 'idle' } as const
async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try { return await fn() } catch (e) { if (e instanceof Error && e.message === 'NEXT_REDIRECT') return undefined; throw e }
}
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f }
const message = (r: unknown) => (r && typeof r === 'object' && 'message' in r ? String((r as { message: string }).message) : '')

let bizId = '', cash = '', bank = '', cust = '', supp = '', itemX = ''
const D = (day: number, month = 3) => `2032-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
const AS_OF = new Date('2034-01-01T00:00:00Z')
const FROM = new Date('1970-01-01T00:00:00Z')

async function sound(label: string) {
  expect(await verifyLedger(bizId), `${label}: ledger differs from documents`).toEqual([])
  const bs = await balanceSheet(bizId, AS_OF)
  expect(bs.balanced, `${label}: difference ${bs.difference}`).toBe(true)
  // Customer and supplier dues in the ledger always agree with the documents behind them
  const owed = await partyOutstanding(bizId)
  const debtors = await partyBalances(bizId, 'DEBTORS')
  for (const [id, amount] of owed) expect((debtors.get(id) ?? amount.minus(amount)).toNumber(), `${label}: customer ${id}`).toBeCloseTo(amount.toNumber(), 2)
  const owing = await supplierOutstanding(bizId)
  const creditors = await partyBalances(bizId, 'CREDITORS')
  for (const [id, amount] of owing) expect((creditors.get(id) ?? amount.minus(amount)).toNumber(), `${label}: supplier ${id}`).toBeCloseTo(amount.toNumber(), 2)
  return bs
}

beforeAll(async () => {
  bizId = (await prisma.business.create({ data: { name: 'Voucher Biz', stateCode: '33', invoicePrefix: 'VB-', nonGstPrefix: 'VBN-' } })).id
  ctx.businessId = bizId
  await run(() => accounts.createAccountAction(idle, form({ name: 'Cash', type: 'CASH', openingBalance: '10000' })))
  await run(() => accounts.createAccountAction(idle, form({ name: 'Bank', type: 'BANK', openingBalance: '50000' })))
  cash = (await prisma.moneyAccount.findFirstOrThrow({ where: { businessId: bizId, name: 'Cash' } })).id
  bank = (await prisma.moneyAccount.findFirstOrThrow({ where: { businessId: bizId, name: 'Bank' } })).id
  await run(() => parties.createPartyAction(idle, form({ type: 'CUSTOMER', name: 'Cust', stateCode: '33' })))
  await run(() => parties.createPartyAction(idle, form({ type: 'SUPPLIER', name: 'Supp', stateCode: '33', gstin: '33AAAAA0000A1Z9' })))
  cust = (await prisma.party.findFirstOrThrow({ where: { businessId: bizId, name: 'Cust' } })).id
  supp = (await prisma.party.findFirstOrThrow({ where: { businessId: bizId, name: 'Supp' } })).id
  await run(() => items.createItemAction(idle, form({ name: 'X', hsnCode: '8414', barcode: '', unit: 'PCS', salePrice: '1000', purchasePrice: '500', gstRatePct: '18', openingStock: '100', lowStockAt: '' })))
  itemX = (await prisma.item.findFirstOrThrow({ where: { businessId: bizId, name: 'X' } })).id
})
afterAll(async () => {
  await prisma.business.deleteMany({ where: { id: bizId } })
})

describe('capital, drawings and other income', () => {
  it('money the owner puts in raises capital and the account', async () => {
    await run(() => vouchers.createMoneyVoucherAction(idle, form({ kind: 'CAPITAL_IN', date: D(1), amount: '5000', accountId: cash })))
    const bs = await sound('capital in')
    expect(bs.cash.toNumber()).toBe(15000)
    expect(bs.capital.toNumber()).toBe(10000 + 50000 + 5000 + 100 * 500) // openings + put in + opening stock
  })

  it('drawings reduce equity and the account, and are not an expense', async () => {
    await run(() => vouchers.createMoneyVoucherAction(idle, form({ kind: 'DRAWINGS', date: D(2), amount: '1000', accountId: cash })))
    const bs = await sound('drawings')
    expect(bs.cash.toNumber()).toBe(14000)
    expect(bs.drawings.toNumber()).toBe(1000)
    const pl = await profitAndLoss(bizId, FROM, AS_OF)
    expect(pl.totalExpenses.toNumber()).toBe(0)
    expect(pl.netProfit.toNumber()).toBe(0)
  })

  it('other income is a profit and needs a reason', async () => {
    const bad = await vouchers.createMoneyVoucherAction(idle, form({ kind: 'OTHER_INCOME', date: D(3), amount: '300', accountId: bank, category: '' }))
    expect(bad.status).toBe('error')
    await run(() => vouchers.createMoneyVoucherAction(idle, form({ kind: 'OTHER_INCOME', date: D(3), amount: '300', accountId: bank, category: 'Interest received' })))
    const bs = await sound('other income')
    expect(bs.bank.toNumber()).toBe(50300)
    const pl = await profitAndLoss(bizId, FROM, AS_OF)
    expect(pl.otherIncome.toNumber()).toBe(300)
    expect(pl.otherIncomeByCategory.map((c) => c.category)).toEqual(['Interest received'])
    expect(pl.netProfit.toNumber()).toBe(300)
  })

  it('account balances include them', async () => {
    const s = await accountBalances(bizId, AS_OF)
    expect(s.cash.toNumber()).toBe(14000)
    expect(s.bank.toNumber()).toBe(50300)
  })

  it('deleting an entry puts the books back', async () => {
    const v = await prisma.voucher.findFirstOrThrow({ where: { businessId: bizId, kind: 'DRAWINGS' } })
    await run(() => vouchers.deleteVoucherAction(form({ voucherId: v.id })))
    const bs = await sound('drawings deleted')
    expect(bs.cash.toNumber()).toBe(15000)
    expect(bs.drawings.toNumber()).toBe(0)
  })
})

describe('journal entries', () => {
  const lines = (rows: { k: string; dr?: number; cr?: number }[]) =>
    JSON.stringify(rows.map((r) => ({ ledgerKey: r.k, debit: r.dr ?? 0, credit: r.cr ?? 0 })))
  const post = (rows: { k: string; dr?: number; cr?: number }[]) =>
    vouchers.createJournalAction(idle, form({ date: D(5), narration: 'Test entry', lines: lines(rows) }))

  it('a balanced entry between accounts is posted', async () => {
    await run(() => post([{ k: 'EXP:Repairs', dr: 400 }, { k: `MONEY:${cash}`, cr: 400 }]))
    const bs = await sound('journal')
    expect(bs.cash.toNumber()).toBe(14600)
    const pl = await profitAndLoss(bizId, FROM, AS_OF)
    expect(pl.expensesByCategory.find((e) => e.category === 'Repairs')?.amount.toNumber()).toBe(400)
  })

  it('debits must equal credits', async () => {
    const r = await post([{ k: 'EXP:Repairs', dr: 400 }, { k: `MONEY:${cash}`, cr: 300 }])
    expect(r.status).toBe('error')
    expect(message(r)).toMatch(/must equal/)
  })

  it('accounts that follow other records cannot be changed by hand', async () => {
    for (const key of ['STOCK', 'DEBTORS', 'CREDITORS', 'GST_OUTPUT', 'LOANS', 'CHEQUES_IN_HAND']) {
      const r = await post([{ k: key, dr: 100 }, { k: `MONEY:${cash}`, cr: 100 }])
      expect(r.status, key).toBe('error')
    }
    const unknown = await post([{ k: 'NOT_AN_ACCOUNT', dr: 100 }, { k: `MONEY:${cash}`, cr: 100 }])
    expect(unknown.status).toBe('error')
    await sound('after refused journals')
  })

  it('a line is a debit or a credit, not both and not neither', async () => {
    expect((await post([{ k: 'EXP:Repairs', dr: 100, cr: 100 }, { k: `MONEY:${cash}`, cr: 0 }])).status).toBe('error')
  })
})

describe('fixed assets and depreciation', () => {
  it('buying one is not an expense: cash becomes an asset', async () => {
    const cashBefore = (await balanceSheet(bizId, AS_OF)).cash.toNumber()
    await run(() => assets.createAssetAction(idle, form({ name: 'Van', date: D(1, 4), cost: '100000', ratePct: '15', method: 'WDV', accountId: bank })))
    const bs = await sound('asset bought')
    expect(bs.fixedAssets.toNumber()).toBe(100000)
    expect(bs.bank.toNumber()).toBe(50300 - 100000)
    expect(bs.cash.toNumber()).toBe(cashBefore)
    expect((await profitAndLoss(bizId, FROM, AS_OF)).totalExpenses.toNumber()).toBe(400) // only the repairs
  })

  it('a year of depreciation lowers the asset and profit; posting it again replaces it', async () => {
    await run(() => assets.postDepreciationAction(form({ year: '2032' })))
    let bs = await sound('depreciation posted')
    expect(bs.fixedAssets.toNumber()).toBe(85000) // bought 1 Apr 2032: a full year at 15%
    const pl = await profitAndLoss(bizId, FROM, AS_OF)
    expect(pl.depreciation.toNumber()).toBe(15000)

    await run(() => assets.createAssetAction(idle, form({ name: 'Computer', date: D(1, 4), cost: '10000', ratePct: '40', method: 'SLM', accountId: bank })))
    await run(() => assets.postDepreciationAction(form({ year: '2032' })))
    bs = await sound('depreciation posted again')
    expect(await prisma.voucher.count({ where: { businessId: bizId, kind: 'DEPRECIATION' } })).toBe(1)
    expect(bs.fixedAssets.toNumber()).toBe(85000 + 6000) // computer: 10,000 less 40%
    expect((await profitAndLoss(bizId, FROM, AS_OF)).depreciation.toNumber()).toBe(19000)
  })

  it('an asset cannot be deleted once depreciation includes it', async () => {
    const van = await prisma.fixedAsset.findFirstOrThrow({ where: { businessId: bizId, name: 'Van' } })
    await run(() => assets.deleteAssetAction(form({ assetId: van.id })))
    expect(await prisma.fixedAsset.count({ where: { id: van.id } })).toBe(1)
    const dep = await prisma.voucher.findFirstOrThrow({ where: { businessId: bizId, kind: 'DEPRECIATION' } })
    await run(() => vouchers.deleteVoucherAction(form({ voucherId: dep.id })))
    await run(() => assets.deleteAssetAction(form({ assetId: van.id })))
    expect(await prisma.fixedAsset.count({ where: { id: van.id } })).toBe(0)
    await sound('asset deleted')
  })
})

describe('bad debts', () => {
  it('a write-off settles invoices, moves no money and is a cost', async () => {
    await run(() => inv.createInvoiceAction(idle, form({ partyId: cust, date: D(1, 5), placeOfSupplyState: '33', isGst: 'true', lines: JSON.stringify([{ itemId: itemX, description: 'X', hsnCode: '8414', qty: 1, unit: 'PCS', rate: 1000, discountPct: 0, gstRatePct: 18 }]) })))
    const cashBefore = (await accountBalances(bizId, AS_OF))
    const r = await inv.writeOffBadDebtAction(idle, form({ partyId: cust, date: D(2, 5), amount: '500' }))
    expect(r.status).toBe('success')
    const after = await accountBalances(bizId, AS_OF)
    expect(after.cash.toNumber()).toBe(cashBefore.cash.toNumber())
    expect(after.bank.toNumber()).toBe(cashBefore.bank.toNumber())
    expect((await partyOutstanding(bizId)).get(cust)?.toNumber()).toBe(680) // 1,180 billed, 500 written off
    const pl = await profitAndLoss(bizId, FROM, AS_OF)
    expect(pl.badDebts.toNumber()).toBe(500)
    const invoice = await prisma.invoice.findFirstOrThrow({ where: { businessId: bizId, partyId: cust } })
    expect(invoice.status).toBe('PARTIAL')
    await sound('bad debt')
  })

  it('you cannot write off more than is owed', async () => {
    const r = await inv.writeOffBadDebtAction(idle, form({ partyId: cust, date: D(3, 5), amount: '681' }))
    expect(r.status).toBe('error')
  })

  it('a write-off is not money received', async () => {
    const received = await prisma.payment.count({ where: { businessId: bizId, writeOff: false } })
    expect(received).toBe(0)
  })
})

describe('supplier discount and issued cheques', () => {
  const purchaseLines = JSON.stringify([{ itemId: itemX, description: 'X', hsnCode: '8414', qty: 2, unit: 'PCS', rate: 500, gstRatePct: 18 }])

  it('a discount settles the bill but only the rest is paid', async () => {
    await run(() => pur.createPurchaseAction(idle, form({ partyId: supp, billNo: 'B-1', date: D(1, 6), lines: purchaseLines }))) // 1,180
    const before = (await accountBalances(bizId, AS_OF)).cash.toNumber()
    await run(() => payOut.createPurchasePaymentAction(idle, form({ partyId: supp, date: D(2, 6), amount: '1100', discount: '80', mode: 'CASH', autoAllocate: '1' })))
    const bill = await prisma.purchase.findFirstOrThrow({ where: { businessId: bizId, billNo: 'B-1' } })
    expect(bill.status).toBe('PAID')
    expect((await supplierOutstanding(bizId)).get(supp)?.toNumber()).toBe(0)
    expect((await accountBalances(bizId, AS_OF)).cash.toNumber()).toBe(before - 1100)
    expect((await profitAndLoss(bizId, FROM, AS_OF)).discountReceived.toNumber()).toBe(80)
    await sound('supplier discount')
  })

  it('a cheque to a supplier settles the bill now and leaves the bank when it clears', async () => {
    await run(() => pur.createPurchaseAction(idle, form({ partyId: supp, billNo: 'B-2', date: D(3, 6), lines: purchaseLines })))
    const bankBefore = (await accountBalances(bizId, AS_OF)).bank.toNumber()
    await run(() => payOut.createPurchasePaymentAction(idle, form({ partyId: supp, date: D(4, 6), amount: '1180', mode: 'CHEQUE', reference: '778899', autoAllocate: '1' })))
    let bs = await sound('cheque issued')
    expect((await supplierOutstanding(bizId)).get(supp)?.toNumber()).toBe(0)
    expect(bs.chequesIssued.toNumber()).toBe(1180)
    expect((await accountBalances(bizId, AS_OF)).bank.toNumber()).toBe(bankBefore) // still in the bank

    const chq = await prisma.purchasePayment.findFirstOrThrow({ where: { businessId: bizId, mode: 'CHEQUE' } })
    expect(chq.chequeStatus).toBe('ISSUED')
    await run(() => cheques.issuedChequeClearedAction(form({ paymentId: chq.id })))
    bs = await sound('cheque cleared')
    expect(bs.chequesIssued.toNumber()).toBe(0)
    expect((await accountBalances(bizId, AS_OF)).bank.toNumber()).toBe(bankBefore - 1180)
  })
})

describe('GST on an expense bought from another state', () => {
  it('shows as IGST in GSTR-3B; otherwise half CGST, half SGST', async () => {
    await run(() => exp.createExpenseAction(idle, form({ date: D(10, 7), category: 'Repairs', amount: '1180', gstAmt: '180', mode: 'CASH', isInterState: 'on' })))
    await run(() => exp.createExpenseAction(idle, form({ date: D(11, 7), category: 'Rent', amount: '1180', gstAmt: '180', mode: 'CASH' })))
    const g = await computeGstr3b(bizId, 2032, 7)
    expect(g.itcExpenses.igst.toNumber()).toBe(180)
    expect(g.itcExpenses.cgst.toNumber()).toBe(90)
    expect(g.itcExpenses.sgst.toNumber()).toBe(90)
    expect(g.itcExpenses.taxableValue.toNumber()).toBe(2000)
    await sound('expenses with GST')
  })
})

describe('cash flow and the period trial balance', () => {
  it('cash flow runs from the opening balances to the real cash and bank balance', async () => {
    const cf = await cashFlow(bizId, FROM, AS_OF)
    const now = await accountBalances(bizId, AS_OF)
    expect(cf.opening.toNumber()).toBe(60000) // the two accounts' opening balances
    expect(cf.closing.toNumber()).toBeCloseTo(now.cash.plus(now.bank).toNumber(), 2)
    const labels = [...cf.operating, ...cf.investing, ...cf.financing].map((l) => l.label)
    expect(labels).toContain('Capital put in by the owner')
    expect(labels).toContain('Other income received')
    expect(labels).not.toContain('Other movements') // every movement is accounted for
  })

  it('a later period starts from the balance the earlier one ended on', async () => {
    const mid = new Date('2032-05-01T00:00:00Z')
    const first = await cashFlow(bizId, FROM, mid)
    const second = await cashFlow(bizId, mid, AS_OF)
    expect(second.opening.toNumber()).toBeCloseTo(first.closing.toNumber(), 2)
    expect(second.closing.toNumber()).toBeCloseTo((await cashFlow(bizId, FROM, AS_OF)).closing.toNumber(), 2)
  })

  it('moves between your own accounts are not cash flow', async () => {
    const before = await cashFlow(bizId, FROM, AS_OF)
    await run(() => accounts.transferMoneyAction(idle, form({ date: D(20, 8), fromAccountId: cash, toAccountId: bank, amount: '1000' })))
    const after = await cashFlow(bizId, FROM, AS_OF)
    expect(after.netChange.toNumber()).toBe(before.netChange.toNumber())
    await sound('after a transfer')
  })

  it('a period trial balance opens and closes at zero, with earlier profit carried forward', async () => {
    const fy = new Date('2032-04-01T00:00:00Z')
    const rows = await periodTrialBalance(bizId, fy, AS_OF)
    const total = (pick: (r: (typeof rows)[number]) => { toNumber(): number }) => rows.reduce((t, r) => t + pick(r).toNumber(), 0)
    expect(total((r) => r.opening)).toBeCloseTo(0, 2)
    expect(total((r) => r.closing)).toBeCloseTo(0, 2)
    expect(total((r) => r.debit)).toBeCloseTo(total((r) => r.credit), 2)
    // Income and expense accounts open at zero in every year
    expect(rows.filter((r) => r.group === 'INCOME' || r.group === 'EXPENSE').every((r) => r.opening.isZero())).toBe(true)
    // Earlier profit is carried forward as a credit (a loss would be a debit): exactly minus the P&L before this year
    const earlier = await profitAndLoss(bizId, FROM, fy)
    expect(earlier.netProfit.toNumber()).toBe(-100)
    expect(rows.find((r) => r.key === 'RETAINED_EARNINGS')?.opening.toNumber()).toBe(100) // a loss of 100 is a debit balance
  })
})
