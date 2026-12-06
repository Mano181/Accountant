import 'dotenv/config'
import Decimal from 'decimal.js'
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
    business: { id: ctx.businessId, name: 'Books Biz', stateCode: '33', invoicePrefix: 'BK-', nonGstPrefix: 'BKN-', lockedThrough: null },
  }),
}))

const { prisma } = await import('@/lib/db')
const inv = await import('@/app/(app)/invoices/actions')
const pur = await import('@/app/(app)/purchases/actions')
const pay = await import('@/app/(app)/payments/actions')
const payOut = await import('@/app/(app)/payment-outs/actions')
const exp = await import('@/app/(app)/expenses/actions')
const cn = await import('@/app/(app)/credit-notes/actions')
const dn = await import('@/app/(app)/debit-notes/actions')
const items = await import('@/app/(app)/items/actions')
const challans = await import('@/app/(app)/delivery-challans/actions')
const { balanceSheet, profitAndLoss } = await import('@/lib/reports')
const { rebuildLedger, verifyLedger, postSource } = await import('@/lib/ledger')
const { trialBalance, partyBalances } = await import('@/lib/ledger-reports')
const { partyOutstanding } = await import('@/lib/balances')

const idle = { status: 'idle' } as const
async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try { return await fn() } catch (e) { if (e instanceof Error && e.message === 'NEXT_REDIRECT') return undefined; throw e }
}
const num = (d: { toString(): string } | null) => Number(d?.toString() ?? 0)
// Records the tests write straight to the database, which the app's actions would have posted
const post = (type: Parameters<typeof postSource>[2], id: string) => prisma.$transaction((tx) => postSource(tx, bizId, type, id))
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f }

let bizId = '', cash = '', bank = ''
let custA = '', custB = '', suppS = '', suppU = '', itemX = ''

const D = (day: number, month = 3) => `2030-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
const invoiceLines = (qty: number, rate: number, gst = 18) => JSON.stringify([{ itemId: itemX, description: 'X', hsnCode: '8414', qty, unit: 'PCS', rate, discountPct: 0, gstRatePct: gst }])
const purchaseLines = (qty: number, rate: number, gst = 18) => JSON.stringify([{ itemId: itemX, description: 'X', hsnCode: '8414', qty, unit: 'PCS', rate, gstRatePct: gst }])
const lastInvoice = () => prisma.invoice.findFirstOrThrow({ where: { businessId: bizId }, orderBy: { createdAt: 'desc' } })

beforeAll(async () => {
  bizId = (await prisma.business.create({ data: { name: 'Books Biz', stateCode: '33', invoicePrefix: 'BK-', nonGstPrefix: 'BKN-' } })).id
  ctx.businessId = bizId
  cash = (await prisma.moneyAccount.create({ data: { businessId: bizId, name: 'Cash', type: 'CASH', openingBalance: '10000' } })).id
  bank = (await prisma.moneyAccount.create({ data: { businessId: bizId, name: 'Bank', type: 'BANK', openingBalance: '50000' } })).id
  custA = (await prisma.party.create({ data: { businessId: bizId, name: 'Cust A', type: 'CUSTOMER', stateCode: '33', openingBalance: '2000' } })).id
  custB = (await prisma.party.create({ data: { businessId: bizId, name: 'Cust B', type: 'CUSTOMER', stateCode: '27', gstin: '27AAPFU0939F1ZV' } })).id
  suppS = (await prisma.party.create({ data: { businessId: bizId, name: 'Supp S', type: 'SUPPLIER', stateCode: '33', gstin: '33AAAAA0000A1Z9', openingBalance: '3000' } })).id
  suppU = (await prisma.party.create({ data: { businessId: bizId, name: 'Supp U', type: 'SUPPLIER', stateCode: '33' } })).id
  for (const id of [cash, bank]) await post('MONEY_OPEN', id)
  for (const id of [custA, custB, suppS, suppU]) await post('PARTY_OPEN', id)
  // Opening stock: 10 units at cost 100
  await run(() => items.createItemAction(idle, form({ name: 'X', hsnCode: '8414', barcode: '', unit: 'PCS', salePrice: '200', purchasePrice: '100', gstRatePct: '18', openingStock: '10', lowStockAt: '' })))
  itemX = (await prisma.item.findFirstOrThrow({ where: { businessId: bizId, name: 'X' } })).id
})
afterAll(async () => {
  await prisma.business.deleteMany({ where: { id: bizId } })
})

async function expectBalanced(asOf: string, label: string) {
  const bs = await balanceSheet(bizId, new Date(`${asOf}T00:00:00Z`))
  expect(bs.difference.toNumber(), `${label}: assets ${bs.totalAssets} vs liabilities ${bs.totalLiabilities} + equity ${bs.totalEquity}`).toBeCloseTo(0, 1)
  expect(bs.balanced).toBe(true)
  return bs
}

describe('the books balance', () => {
  it('start: opening positions only', async () => {
    const bs = await expectBalanced('2030-03-02', 'opening')
    expect(bs.cash.toNumber()).toBe(10000)
    expect(bs.bank.toNumber()).toBe(50000)
    expect(bs.inventoryValue.toNumber()).toBe(1000)
    expect(bs.accountsReceivable.toNumber()).toBe(2000)
    expect(bs.accountsPayable.toNumber()).toBe(3000)
    expect(bs.capital.toNumber()).toBe(10000 + 50000 + 2000 + 1000 - 3000)
    expect(bs.retainedEarnings.toNumber()).toBe(0)
  })

  it('purchases from registered, unregistered and reverse-charge suppliers', async () => {
    await run(() => pur.createPurchaseAction(idle, form({ partyId: suppS, billNo: 'S-1', date: D(3), lines: purchaseLines(20, 120) })))
    await run(() => pur.createPurchaseAction(idle, form({ partyId: suppU, billNo: 'U-1', date: D(3), lines: purchaseLines(5, 130) })))
    await run(() => pur.createPurchaseAction(idle, form({ partyId: suppU, billNo: 'U-RC', date: D(4), reverseCharge: 'true', lines: purchaseLines(2, 140) })))
    const bs = await expectBalanced('2030-03-10', 'after purchases')
    expect(bs.inventoryValue.toNumber()).toBeCloseTo(1000 + 2400 + 650 + 280, 1)
    const pl = await profitAndLoss(bizId, new Date('2030-03-01T00:00:00Z'), new Date('2030-03-10T00:00:00Z'))
    // GST on the unregistered, non-reverse-charge bill (117) can't be claimed, so it is a cost
    expect(pl.ineligibleGst.toNumber()).toBeCloseTo(117, 1)
  })

  it('sales: GST invoice with rounding, walk-in sale, payments by cash, UPI (advance) and cheque', async () => {
    await run(() => inv.createInvoiceAction(idle, form({ partyId: custA, date: D(5), placeOfSupplyState: '33', isGst: 'true', lines: invoiceLines(3, 199.99) })))
    const a = await lastInvoice()
    await run(() => inv.createInvoiceAction(idle, form({ partyId: '', date: D(5), placeOfSupplyState: '33', isGst: 'true', lines: invoiceLines(2, 250) }))) // walk-in, unpaid
    await run(() => inv.createInvoiceAction(idle, form({ partyId: custB, date: D(6), placeOfSupplyState: '27', isGst: 'true', lines: invoiceLines(4, 210) })))
    await expectBalanced('2030-03-11', 'after sales')

    await inv.recordPaymentAction(idle, form({ invoiceId: a.id, amount: '300', date: D(7), mode: 'CASH' }))
    await run(() => pay.createPaymentAction(idle, form({ partyId: custB, amount: '5000', date: D(7), mode: 'UPI' }))) // larger than owed: an advance
    await run(() => pay.createPaymentAction(idle, form({ partyId: custA, amount: '400', date: D(8), mode: 'CHEQUE', reference: '000123' })))
    const bs = await expectBalanced('2030-03-12', 'after receipts')
    expect(bs.chequesInHand.toNumber()).toBe(400) // not in the bank until it clears
  })

  it('supplier payments, expenses (with and without GST), a GST payment, a loan and its repayments', async () => {
    const s1 = await prisma.purchase.findFirstOrThrow({ where: { businessId: bizId, billNo: 'S-1' } })
    await pur.recordPurchasePaymentAction(idle, form({ purchaseId: s1.id, amount: '1000', date: D(9), mode: 'BANK' }))
    await run(() => payOut.createPurchasePaymentAction(idle, form({ partyId: suppU, amount: '5000', date: D(9), mode: 'CASH' }))) // advance to an unregistered supplier
    await run(() => exp.createExpenseAction(idle, form({ date: D(10), category: 'Rent', amount: '1180', gstAmt: '180', mode: 'BANK' })))
    await run(() => exp.createExpenseAction(idle, form({ date: D(10), category: 'Transport', amount: '300', mode: 'CASH' })))
    await run(() => exp.createExpenseAction(idle, form({ date: D(11), category: 'GST payment', amount: '200', mode: 'BANK' })))

    const loan = await prisma.loan.create({ data: { businessId: bizId, accountId: bank, number: 'L-1', lenderName: 'Bank X', principalAmt: '20000', interestRate: '10', disbursalDate: new Date(`${D(8)}T00:00:00Z`) } })
    await post('LOAN', loan.id)
    const emi = await prisma.loanPayment.create({ data: { loanId: loan.id, date: new Date(`${D(12)}T00:00:00Z`), amount: '2000', type: 'EMI', mode: 'BANK', accountId: bank } })
    const interest = await prisma.loanPayment.create({ data: { loanId: loan.id, date: new Date(`${D(12)}T00:00:00Z`), amount: '300', type: 'INTEREST', mode: 'BANK', accountId: bank } })
    await post('LOAN_PAYMENT', emi.id)
    await post('LOAN_PAYMENT', interest.id)
    const bs = await expectBalanced('2030-03-13', 'after payments, expenses and loan')
    expect(bs.loansOutstanding.toNumber()).toBe(18000)
  })

  it('returns, a stock correction, a transfer, an edit and the cancellation of a paid invoice', async () => {
    await run(() => cn.createCreditNoteAction(idle, form({ partyId: custA, date: D(13), placeOfSupplyState: '33', isGst: 'true', lines: JSON.stringify([{ itemId: itemX, description: 'X', hsnCode: '8414', qty: 1, unit: 'PCS', rate: 199.99, gstRatePct: 18 }]) })))
    await run(() => dn.createDebitNoteAction(idle, form({ partyId: suppS, date: D(13), placeOfSupplyState: '33', isGst: 'true', lines: JSON.stringify([{ itemId: itemX, description: 'X', hsnCode: '8414', qty: 2, unit: 'PCS', rate: 120, gstRatePct: 18 }]) })))
    const cur = await prisma.item.findUniqueOrThrow({ where: { id: itemX } })
    await items.adjustStockAction(itemX, idle, form({ countedQty: String(num(cur.stockQty) - 1) }))
    const transfer = await prisma.accountTransfer.create({ data: { businessId: bizId, date: new Date(`${D(14)}T00:00:00Z`), fromAccountId: cash, toAccountId: bank, amount: '4000' } })
    await post('TRANSFER', transfer.id)
    await expectBalanced('2030-03-15', 'after returns, correction, transfer')

    // Edit an invoice, then cancel one that has been paid: its payment becomes an advance
    const b = await prisma.invoice.findFirstOrThrow({ where: { businessId: bizId, partyId: custB } })
    await run(() => inv.updateInvoiceAction(b.id, idle, form({ partyId: custB, date: D(6), placeOfSupplyState: '27', isGst: 'true', lines: invoiceLines(5, 215) })))
    await expectBalanced('2030-03-16', 'after an edit')
    const a = await prisma.invoice.findFirstOrThrow({ where: { businessId: bizId, partyId: custA }, orderBy: { createdAt: 'asc' } })
    await run(() => inv.deleteInvoiceAction(form({ invoiceId: a.id })))
    await expectBalanced('2030-03-17', 'after cancelling a paid invoice')
  })

  it('also balances as of earlier dates and after everything', async () => {
    for (const day of ['2030-03-03', '2030-03-06', '2030-03-09', '2030-03-12', '2030-03-14', '2030-04-30', '2031-01-01']) {
      await expectBalanced(day, `as of ${day}`)
    }
  })

  it('the clearing of the cheque moves it from cheques-in-hand into the bank', async () => {
    const before = await balanceSheet(bizId, new Date('2030-04-30T00:00:00Z'))
    const chq = await prisma.payment.findFirstOrThrow({ where: { businessId: bizId, mode: 'CHEQUE' } })
    expect(chq.chequeStatus).toBe('RECEIVED')
    await prisma.payment.update({ where: { id: chq.id }, data: { chequeStatus: 'CLEARED' } })
    await post('PAYMENT', chq.id)
    const after = await balanceSheet(bizId, new Date('2030-04-30T00:00:00Z'))
    expect(after.chequesInHand.toNumber()).toBe(0)
    expect(after.bank.toNumber()).toBeCloseTo(before.bank.toNumber() + 400, 2)
    expect(after.difference.toNumber()).toBeCloseTo(0, 1)
  })

  it('everything the actions posted is exactly what the documents say', async () => {
    // No rebuild here: this checks the posting done by the actions themselves
    expect(await verifyLedger(bizId)).toEqual([])
  })

  it('profit and loss reconciles its own stock figures', async () => {
    const pl = await profitAndLoss(bizId, new Date('1970-01-01T00:00:00Z'), new Date('2031-01-01T00:00:00Z'))
    // closing = opening + purchases + new opening stock + corrections - cost of goods sold
    const rebuilt = pl.openingStock.plus(pl.purchases).plus(pl.newOpeningStock).plus(pl.stockCorrections).minus(pl.costOfGoodsSold)
    expect(rebuilt.toNumber()).toBeCloseTo(pl.closingStock.toNumber(), 1)
    expect(pl.expensesByCategory.map((e) => e.category).sort()).toEqual(['Rent', 'Transport'])
    // Rent of 1180 with 180 GST costs 1000; the GST payment is not an expense
    expect(pl.expensesByCategory.find((e) => e.category === 'Rent')?.amount.toNumber()).toBe(1000)
    expect(pl.loanInterest.toNumber()).toBe(300)
    const bs = await balanceSheet(bizId, new Date('2031-01-01T00:00:00Z'))
    expect(bs.retainedEarnings.toNumber()).toBeCloseTo(pl.netProfit.toNumber(), 2)
  })

  it('an invoice with "received now" and a purchase with "paid now" keep the sheet balanced', async () => {
    await run(() => inv.createInvoiceAction(idle, form({ partyId: custA, date: D(15), placeOfSupplyState: '33', isGst: 'true', lines: invoiceLines(2, 200), receivedNow: '1', receivedAmount: '300', receivedMode: 'UPI' })))
    await run(() => inv.createInvoiceAction(idle, form({ partyId: '', date: D(15), placeOfSupplyState: '33', isGst: 'true', lines: invoiceLines(1, 200), receivedNow: '1', receivedMode: 'CASH' }))) // walk-in, paid in full
    await run(() => pur.createPurchaseAction(idle, form({ partyId: suppS, billNo: 'S-PN', date: D(15), lines: purchaseLines(3, 100), paidNow: '1', paidAmount: '200', paidMode: 'BANK' })))
    // The same again, split across modes (cash + UPI to the bank; bank + cash to a supplier)
    await run(() => inv.createInvoiceAction(idle, form({ partyId: custA, date: D(15), placeOfSupplyState: '33', isGst: 'true', lines: invoiceLines(1, 200), receivedNow: '1', splits: JSON.stringify([{ mode: 'CASH', amount: '100' }, { mode: 'UPI', amount: '50', reference: 'U1' }]) })))
    await run(() => pur.createPurchaseAction(idle, form({ partyId: suppS, billNo: 'S-PN2', date: D(15), lines: purchaseLines(2, 100), paidNow: '1', splits: JSON.stringify([{ mode: 'BANK', amount: '120' }, { mode: 'CASH', amount: '80' }]) })))
    await expectBalanced('2030-03-15', 'after received-now and paid-now')
    await expectBalanced('2031-01-01', 'at the end')
    expect(await verifyLedger(bizId)).toEqual([])
  })

  it('a delivery challan changes nothing until it is billed, then it is an ordinary sale', async () => {
    const before = await balanceSheet(bizId, new Date('2031-01-01T00:00:00Z'))
    await run(() => challans.createChallanAction(idle, form({ partyId: custA, date: D(16), lines: JSON.stringify([{ itemId: itemX, description: 'X', qty: 1, unit: 'PCS' }]) })))
    const challan = await prisma.deliveryChallan.findFirstOrThrow({ where: { businessId: bizId } })
    const open = await balanceSheet(bizId, new Date('2031-01-01T00:00:00Z'))
    expect(open.totalAssets.toString()).toBe(before.totalAssets.toString())
    await run(() => inv.createInvoiceAction(idle, form({ partyId: custA, date: D(16), placeOfSupplyState: '33', isGst: 'true', challanIds: challan.id, lines: invoiceLines(1, 200) })))
    expect((await prisma.deliveryChallan.findUniqueOrThrow({ where: { id: challan.id } })).status).toBe('BILLED')
    await expectBalanced('2031-01-01', 'after billing a challan')
    expect(await verifyLedger(bizId)).toEqual([])
  })
})

describe('the ledger is sound and agrees with the documents behind it', () => {
  const DATES = ['2030-03-02', '2030-03-03', '2030-03-06', '2030-03-09', '2030-03-12', '2030-03-14', '2030-03-17', '2030-04-30', '2031-01-01']
  const at = (d: string) => new Date(`${d}T00:00:00Z`)

  it('rebuilds with every entry balanced and nothing left to fix', async () => {
    const { entries } = await rebuildLedger(bizId)
    expect(entries).toBeGreaterThan(10)
    expect(await verifyLedger(bizId)).toEqual([])
  })

  it('the trial balance nets to zero at every date', async () => {
    for (const d of DATES) {
      const tb = await trialBalance(bizId, at(d))
      expect(tb.debit.minus(tb.credit).toNumber(), d).toBeCloseTo(0, 4)
    }
  })

  it('each customer\'s balance in the ledger equals partyOutstanding', async () => {
    const owed = await partyOutstanding(bizId)
    const inLedger = await partyBalances(bizId, 'DEBTORS')
    for (const [id, amount] of owed) {
      expect((inLedger.get(id) ?? new Decimal(0)).toNumber(), id).toBeCloseTo(amount.toNumber(), 2)
    }
  })

  it('the balance sheet balances at every date', async () => {
    for (const d of DATES) expect((await balanceSheet(bizId, at(d))).balanced, d).toBe(true)
  })
})
