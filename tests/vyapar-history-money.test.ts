import 'dotenv/config'
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { makeHistoryVyb, HISTORY_EXPECTED } from './vyb-history-fixture'

vi.mock('next/cache', () => ({ revalidatePath: () => {}, revalidateTag: () => {} }))
const redirects: string[] = []
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { redirects.push(url); throw new Error('NEXT_REDIRECT') },
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
}))

const ctx = { businessId: '', role: 'OWNER' as 'OWNER' | 'STAFF' }
vi.mock('@/lib/tenant', () => ({
  requireBusiness: async () => ({
    userId: null, role: ctx.role,
    business: { id: ctx.businessId, name: 'VM Biz', stateCode: '34', invoicePrefix: 'INV-', nonGstPrefix: 'BOS-', lockedThrough: null },
  }),
}))

const { prisma } = await import('@/lib/db')
const act = await import('@/app/(app)/settings/vyapar-import/actions')
const { importHistory } = await import('@/lib/vyapar-history')
const { importHistoryMoney } = await import('@/lib/vyapar-history-money')
const { readVyaparHistory } = await import('@/lib/vyapar-history-read')
const { reconcileHistory } = await import('@/lib/vyapar-history-check')
const { verifyLedger } = await import('@/lib/ledger')
const { balanceSheet } = await import('@/lib/reports')
const { trialBalance } = await import('@/lib/ledger-reports')
const { partyOutstanding, supplierOutstanding, totalLoanOutstanding } = await import('@/lib/balances')
const { accountBalances } = await import('@/lib/accounts')

const idle = { status: 'idle' } as const
async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try { return await fn() } catch (e) { if (e instanceof Error && e.message === 'NEXT_REDIRECT') return undefined; throw e }
}
const form = (bytes: Uint8Array) => { const f = new FormData(); f.set('backupFile', new File([new Uint8Array(bytes)], 'x.vyb')); return f }
const num = (v: { toString(): string } | null | undefined) => (v == null ? 0 : Number(v.toString()))

let vyb: Uint8Array
let bizId = '', otherId = '', restartId = '', verbatimId = ''
const ids: string[] = []
const mk = async (name: string) => { const b = await prisma.business.create({ data: { name, stateCode: '34' } }); ids.push(b.id); return b.id }
let result: Awaited<ReturnType<typeof act.importHistoryAction>>

/** A business's documents by Vyapar transaction id, through the import map. */
async function appIds(businessId: string, kind: string) {
  return new Map((await prisma.vyaparImportMap.findMany({ where: { businessId, kind } })).map((m) => [Number(m.vyaparId), m.appId]))
}
const invoiceByTxn = async (businessId: string, txn: number) => prisma.invoice.findFirstOrThrow({ where: { businessId, id: (await appIds(businessId, 'INVOICE')).get(txn) } })
const purchaseByTxn = async (businessId: string, txn: number) => prisma.purchase.findFirstOrThrow({ where: { businessId, id: (await appIds(businessId, 'PURCHASE')).get(txn) } })

beforeAll(async () => {
  vyb = await makeHistoryVyb()
  bizId = await mk('VM Biz'); otherId = await mk('VM Other'); restartId = await mk('VM Restart'); verbatimId = await mk('VM Verbatim')
  ctx.businessId = bizId
  await prisma.party.create({ data: { businessId: otherId, name: 'Party A', type: 'CUSTOMER', openingBalance: '77' } })
  result = await act.importHistoryAction(idle, form(vyb))
})
afterAll(async () => { await prisma.business.deleteMany({ where: { id: { in: ids } } }) })

describe('Vyapar history import: payments and allocations', () => {
  it('imports everything through the action and reports counts, issues and the netting amount', async () => {
    expect(result.status).toBe('done')
    expect(result.created).toMatchObject({
      payments: 4, paymentsAtSale: 1, purchasePayments: 3, paymentsAtPurchase: 1, allocations: 3, noteApplications: 2, advanceAllocations: 6,
      expenses: 3, loans: 2, loanIncreases: 1, loanPayments: 3, loanFees: 1, cashAdjustments: 2,
    })
    expect(result.created?.revaluations).toBeGreaterThan(0)
    expect(result.issues).toMatchObject({ nettingLinkNotImported: 1, loanFeeInferred: 1, loanIncreaseInferred: 1, cashAdjustmentInferred: 2 })
    expect(result.issueAmounts).toEqual({ nettingLinkNotImported: '40.00' })
  })

  it('writes every payment as ONE cash payment dated as in Vyapar, keeping text hints in the reference', async () => {
    const cash = await prisma.moneyAccount.findFirstOrThrow({ where: { businessId: bizId, type: 'CASH' } })
    const pays = await prisma.payment.findMany({ where: { businessId: bizId }, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] })
    // 4 payments in plus the cash taken at sale 3
    expect(pays).toHaveLength(5)
    for (const p of pays) expect(p).toMatchObject({ mode: 'CASH', accountId: cash.id, chequeStatus: null, writeOff: false })
    expect(pays.map((p) => [p.date.toISOString().slice(0, 10), num(p.amount)])).toEqual([
      ['2026-04-10', 100], ['2026-04-30', 200], ['2026-05-04', 300], ['2026-05-05', 60], ['2026-05-10', 40],
    ])
    expect(pays.find((p) => num(p.amount) === 200)).toMatchObject({ reference: 'g pay', notes: 'Vyapar PAY-1011' })
    expect(pays.find((p) => num(p.amount) === 60)?.reference).toBe('NEFT 1')
    const out = await prisma.purchasePayment.findMany({ where: { businessId: bizId } })
    expect(out).toHaveLength(4)
    for (const p of out) expect(p).toMatchObject({ mode: 'CASH', accountId: cash.id, chequeStatus: null })
    expect(num(out.find((p) => p.notes?.startsWith('Paid at purchase'))?.amount)).toBe(100)
  })

  it('creates the cash taken at a sale or purchase as its own payment, allocated fully to that document', async () => {
    const s3 = await invoiceByTxn(bizId, 3)
    const pay = await prisma.payment.findFirstOrThrow({ where: { businessId: bizId, notes: { startsWith: 'Received at sale' } }, include: { allocations: true } })
    expect(num(pay.amount)).toBe(100)
    expect(pay.date.toISOString().slice(0, 10)).toBe('2026-04-10')
    expect(pay.allocations.map((a) => [a.invoiceId, num(a.amount)])).toEqual([[s3.id, 100]])
    const p3 = await purchaseByTxn(bizId, 12)
    const ppay = await prisma.purchasePayment.findFirstOrThrow({ where: { businessId: bizId, notes: { startsWith: 'Paid at purchase' } }, include: { allocations: true } })
    expect(ppay.allocations.map((a) => [a.purchaseId, num(a.amount)])).toEqual([[p3.id, 100]])
  })

  it('reproduces Vyapar\'s paid status verbatim when advances are not spread, and the netting links stay out', async () => {
    const model = await readVyaparHistory(vyb)
    const r = await importHistory(prisma, verbatimId, model)
    const money = await importHistoryMoney(prisma, verbatimId, model, r.maps, { spreadAdvances: false, matchVyaparStockValue: false })
    expect(money.created.advanceAllocations).toBeUndefined()
    expect(money.created.revaluations).toBeUndefined()
    const statusOf = { 1: 'UNPAID', 2: 'PARTIAL', 3: 'PAID' } as const
    for (const d of model.sales) expect((await invoiceByTxn(verbatimId, d.txnId)).status, `sale ${d.txnId}`).toBe(statusOf[d.paymentStatus as 1 | 2 | 3])
    for (const d of model.purchases) expect((await purchaseByTxn(verbatimId, d.txnId)).status, `purchase ${d.txnId}`).toBe(statusOf[d.paymentStatus as 1 | 2 | 3])
    // Links give exactly: sale 1 paid by payment 40, sale 3 by cash 100 + payment 44
    expect(num((await invoiceByTxn(verbatimId, 1)).amountPaid)).toBe(118)
    expect(num((await invoiceByTxn(verbatimId, 3)).amountPaid)).toBe(160)
    // The party totals are the same either way
    const cust = await partyOutstanding(verbatimId), supp = await supplierOutstanding(verbatimId)
    for (const p of await prisma.party.findMany({ where: { businessId: verbatimId } })) {
      expect((num(cust.get(p.id)) - num(supp.get(p.id))).toFixed(2), p.name).toBe(HISTORY_EXPECTED.partyBalances[p.name])
    }
    expect(await verifyLedger(verbatimId)).toEqual([])
  })

  it('spreads leftover advances oldest-first without over-allocating', async () => {
    const st = async (txn: number) => { const i = await invoiceByTxn(bizId, txn); return [i.status, num(i.amountPaid)] }
    expect(await st(1)).toEqual(['PAID', 118])
    expect(await st(2)).toEqual(['PAID', 32]) // 32 of payment 40's spare 82, the oldest invoice
    expect(await st(3)).toEqual(['PARTIAL', 160]) // cash 100 + payment 44's 60
    expect(await st(4)).toEqual(['PAID', 236]) // payment 43 is bigger than all dues
    expect(await st(5)).toEqual(['PARTIAL', 75]) // credit note 25 + the last 50 of payment 40: still partly covered
    const pst = async (txn: number) => { const i = await purchaseByTxn(bizId, txn); return [i.status, num(i.amountPaid)] }
    expect(await pst(10)).toEqual(['PAID', 118]) // debit note 20 + 98 of payment 41
    expect(await pst(11)).toEqual(['PAID', 510]) // link 500 + 10 spread
    expect(await pst(12)).toEqual(['PARTIAL', 190]) // cash 100 + 90 spread
    // A payment never allocates more than its amount, a document never takes more than its total
    for (const p of await prisma.payment.findMany({ where: { businessId: bizId }, include: { allocations: true } })) {
      expect(p.allocations.reduce((t, a) => t + num(a.amount), 0)).toBeLessThanOrEqual(num(p.amount))
    }
    for (const p of await prisma.purchasePayment.findMany({ where: { businessId: bizId }, include: { allocations: true } })) {
      expect(p.allocations.reduce((t, a) => t + num(a.amount), 0)).toBeLessThanOrEqual(num(p.amount))
    }
    for (const i of await prisma.invoice.findMany({ where: { businessId: bizId, status: { not: 'CANCELLED' } } })) expect(num(i.amountPaid)).toBeLessThanOrEqual(num(i.total))
    // Payment 43 keeps what no invoice needs; the payment linked to an opening is not spread
    const left = async (amount: number) => {
      const p = await prisma.payment.findFirstOrThrow({ where: { businessId: bizId, amount: String(amount), notes: { startsWith: 'Vyapar' } }, include: { allocations: true } })
      return num(p.amount) - p.allocations.reduce((t, a) => t + num(a.amount), 0)
    }
    expect(await left(300)).toBe(64)
    expect(await left(40)).toBe(40)
    expect(await left(200)).toBe(0)
    // Cancelled sale 6 was never touched
    expect((await invoiceByTxn(bizId, 6)).status).toBe('CANCELLED')
    expect(await prisma.paymentAllocation.count({ where: { invoice: { id: (await invoiceByTxn(bizId, 6)).id } } })).toBe(0)
  })

  it('makes every party\'s balance equal Vyapar\'s, customers and suppliers', async () => {
    const cust = await partyOutstanding(bizId), supp = await supplierOutstanding(bizId)
    const parties = await prisma.party.findMany({ where: { businessId: bizId } })
    expect(parties).toHaveLength(4)
    for (const p of parties) expect((num(cust.get(p.id)) - num(supp.get(p.id))).toFixed(2), p.name).toBe(HISTORY_EXPECTED.partyBalances[p.name])
  })

  it('applies credit and debit notes as the links give and leaves the rest unapplied', async () => {
    const cns = await prisma.creditNote.findMany({ where: { businessId: bizId }, orderBy: { number: 'asc' }, include: { allocations: true } })
    expect(cns.map((c) => c.allocations.length)).toEqual([1, 0])
    const byNo = Object.fromEntries(cns.map((c) => [c.number, c]))
    expect([byNo['SR-1011'].status, num(byNo['SR-1011'].amountApplied)]).toEqual(['PARTIAL', 25])
    expect([byNo['SR-1012'].status, num(byNo['SR-1012'].amountApplied)]).toEqual(['ISSUED', 0]) // its only link is to a party opening
    const dns = await prisma.debitNote.findMany({ where: { businessId: bizId }, orderBy: { number: 'asc' } })
    expect(dns.map((d) => [d.status, num(d.amountApplied)]).sort()).toEqual([['APPLIED', 20], ['ISSUED', 0]])
  })

  it('imports expenses with their categories, and the loan fee as an expense', async () => {
    const ex = await prisma.expense.findMany({ where: { businessId: bizId } })
    const by = (c: string) => ex.filter((e) => e.category === c)
    expect(by('Category 1').map((e) => num(e.amount)).sort((a, b) => a - b)).toEqual([20, 80])
    expect(by('Category 2').map((e) => num(e.amount))).toEqual([15])
    expect(by('Loan processing fee').map((e) => num(e.amount))).toEqual([100])
    const cash = await prisma.moneyAccount.findFirstOrThrow({ where: { businessId: bizId, type: 'CASH' } })
    for (const e of ex) expect(e).toMatchObject({ mode: 'CASH', accountId: cash.id, gstAmt: expect.anything() })
    expect(by('Category 1').find((e) => num(e.amount) === 80)?.note).toBe('Service S')
    expect(by('Category 1').find((e) => num(e.amount) === 20)?.note).toBe('Tea')
  })

  it('imports loans with their payments, an increase as its own loan, and closes a repaid one', async () => {
    const loans = await prisma.loan.findMany({ where: { businessId: bizId }, orderBy: { disbursalDate: 'asc' }, include: { payments: true } })
    expect(loans).toHaveLength(3)
    const l1 = loans.find((l) => num(l.principalAmt) === 5000)!
    expect(l1).toMatchObject({ lenderName: 'Test Lender', status: 'ACTIVE' })
    expect(num(l1.interestRate)).toBe(10)
    expect(l1.maturityDate?.toISOString().slice(0, 10)).toBe('2027-04-01')
    expect(l1.payments.map((p) => [p.type, num(p.amount)]).sort()).toEqual([['INTEREST', 50], ['PRINCIPAL', 400]])
    expect(loans.find((l) => num(l.principalAmt) === 1000)).toMatchObject({ status: 'CLOSED' })
    const top = loans.find((l) => num(l.principalAmt) === 300)!
    expect(top.notes).toMatch(/^Increase on /)
    expect(top.disbursalDate.toISOString().slice(0, 10)).toBe('2026-07-01')
    expect((await totalLoanOutstanding(bizId)).toNumber()).toBe(4900) // 4600 + 300
  })

  it('imports cash adjustments as capital introduced and drawings in the Cash account', async () => {
    const v = await prisma.voucher.findMany({ where: { businessId: bizId }, orderBy: { date: 'asc' } })
    expect(v.map((x) => [x.kind, num(x.amount), x.narration])).toEqual([['CAPITAL_IN', 1000, 'Cash added (Vyapar adjustment)'], ['DRAWINGS', 200, 'Withdrawn']])
  })

  it('revalues stock to Vyapar\'s value without touching quantities', async () => {
    const items = await prisma.item.findMany({ where: { businessId: bizId } })
    expect(items.reduce((t, i) => t + num(i.stockValue), 0).toFixed(2)).toBe(HISTORY_EXPECTED.stockValue)
    for (const it of items) expect(it.stockQty.toString(), it.name).toBe(HISTORY_EXPECTED.stock[it.name])
    const rows = await prisma.stockLedger.findMany({ where: { businessId: bizId, refType: 'STOCK_REVALUATION' } })
    expect(rows.length).toBeGreaterThan(0)
    for (const r of rows) expect(num(r.qtyDelta)).toBe(0)
    const w = items.find((i) => i.name === 'Item W')!
    expect(num(w.stockValue)).toBe(120) // 127.5 by the replay
    expect(num(rows.find((r) => r.itemId === w.id)?.valueDelta)).toBe(-7.5)
    expect(num(items.find((i) => i.name === 'Item Z')!.stockValue)).toBe(0)
  })

  it('leaves the ledger clean, the trial balance level and the balance sheet balanced at several dates', async () => {
    expect(await verifyLedger(bizId)).toEqual([])
    const tb = await trialBalance(bizId, new Date('2027-01-01T00:00:00Z'))
    expect(tb.debit.minus(tb.credit).toNumber()).toBe(0)
    for (const d of ['2026-03-31', '2026-04-01', '2026-04-11', '2026-05-06', '2026-05-31', '2026-06-30', '2026-07-02', '2026-12-31']) {
      expect((await balanceSheet(bizId, new Date(`${d}T00:00:00Z`))).difference.toNumber(), d).toBeCloseTo(0, 2)
    }
    // Cash in the books is what the file's flows imply (opening, money in and out, adjustments, loans)
    expect((await accountBalances(bizId)).cash.toNumber()).toBe(5385.5)
  })

  it('audits the money step with counts and no names', async () => {
    const logs = await prisma.auditLog.findMany({ where: { businessId: bizId, action: 'vyapar.history.money' } })
    expect(logs).toHaveLength(1)
    expect(logs[0].summary).toMatch(/payments 4.*expenses 3/)
    expect(logs[0].summary).not.toMatch(/Party|Loan 1/)
  })

  it('re-running adds nothing', async () => {
    const before = await prisma.vyaparImportMap.count({ where: { businessId: bizId } })
    const counts = async () => [await prisma.payment.count({ where: { businessId: bizId } }), await prisma.paymentAllocation.count({ where: { payment: { businessId: bizId } } }),
      await prisma.expense.count({ where: { businessId: bizId } }), await prisma.loan.count({ where: { businessId: bizId } }), await prisma.voucher.count({ where: { businessId: bizId } }),
      await prisma.stockLedger.count({ where: { businessId: bizId } }), await prisma.journalEntry.count({ where: { businessId: bizId } })]
    const c0 = await counts()
    const r = await act.importHistoryAction(idle, form(vyb))
    expect(r.status).toBe('done')
    expect(r.created).toEqual({})
    expect(await counts()).toEqual(c0)
    expect(await prisma.vyaparImportMap.count({ where: { businessId: bizId } })).toBe(before)
  })

  it('resumes an interrupted money step without duplicates and reaches the same totals', async () => {
    const model = await readVyaparHistory(vyb)
    const r = await importHistory(prisma, restartId, model)
    let n = 0
    await expect(importHistoryMoney(prisma, restartId, model, r.maps, {
      onProgress: (p) => { if (p.phase === 'payments' && ++n === 2) throw new Error('stop here') },
    })).rejects.toThrow('stop here')
    expect(await prisma.payment.count({ where: { businessId: restartId } })).toBeGreaterThan(0)
    expect(await prisma.expense.count({ where: { businessId: restartId } })).toBe(0)
    await importHistoryMoney(prisma, restartId, model, r.maps)
    const again = await importHistoryMoney(prisma, restartId, model, r.maps)
    expect(again.created).toEqual({})
    const sig = async (b: string) => ({
      pay: await prisma.payment.count({ where: { businessId: b } }), ppay: await prisma.purchasePayment.count({ where: { businessId: b } }),
      alloc: num((await prisma.paymentAllocation.aggregate({ where: { payment: { businessId: b } }, _sum: { amount: true } }))._sum.amount),
      palloc: num((await prisma.purchasePaymentAllocation.aggregate({ where: { payment: { businessId: b } }, _sum: { amount: true } }))._sum.amount),
      paid: num((await prisma.invoice.aggregate({ where: { businessId: b }, _sum: { amountPaid: true } }))._sum.amountPaid),
      exp: await prisma.expense.count({ where: { businessId: b } }), loans: await prisma.loan.count({ where: { businessId: b } }),
      loanPay: await prisma.loanPayment.count({ where: { loan: { businessId: b } } }), vouchers: await prisma.voucher.count({ where: { businessId: b } }),
      reval: await prisma.stockLedger.count({ where: { businessId: b, refType: 'STOCK_REVALUATION' } }), entries: await prisma.journalEntry.count({ where: { businessId: b } }),
    })
    expect(await sig(restartId)).toEqual(await sig(bizId))
    expect(await verifyLedger(restartId)).toEqual([])
    const cust = await partyOutstanding(restartId), supp = await supplierOutstanding(restartId)
    for (const p of await prisma.party.findMany({ where: { businessId: restartId } })) {
      expect((num(cust.get(p.id)) - num(supp.get(p.id))).toFixed(2), p.name).toBe(HISTORY_EXPECTED.partyBalances[p.name])
    }
  })

  it('reports the reconciliation all OK on the clean fixture and flags an injected mismatch', async () => {
    const model = await readVyaparHistory(vyb)
    const report = await reconcileHistory(prisma, bizId, model)
    expect(report.rows.filter((r) => r.status === 'DIFF').map((r) => `${r.key} ${r.expected} ${r.actual}`)).toEqual([])
    expect(report.passed).toBe(true)
    const keys = report.rows.map((r) => r.key)
    for (const k of ['parties.balance', 'stock.value.total', 'docs.sales.total', 'payments.in.total', 'advances.in', 'gst.output', 'expenses.total', 'cash.position', 'loans.1', 'ledger.verify', 'netting.skipped']) expect(keys).toContain(k)
    expect(report.rows.find((r) => r.key === 'cash.position')).toMatchObject({ status: 'INFO', expected: '5385.50', diff: '0.00' })
    expect(report.rows.find((r) => r.key === 'parties.balance')).toMatchObject({ expected: '4', actual: '4' })
    expect(report.rows.filter((r) => r.key.startsWith('books.balanceSheet')).length).toBeGreaterThanOrEqual(3)

    // Inject: a party's opening changed with no repost, and a payment edited
    const party = await prisma.party.findFirstOrThrow({ where: { businessId: bizId, name: 'Party A' } })
    await prisma.party.update({ where: { id: party.id }, data: { openingBalance: '501' } })
    const bad = await reconcileHistory(prisma, bizId, model)
    expect(bad.passed).toBe(false)
    const diffKeys = bad.rows.filter((r) => r.status === 'DIFF').map((r) => r.key)
    expect(diffKeys).toContain('parties.balance')
    expect(diffKeys).toContain('ledger.verify')
    expect(bad.rows.find((r) => r.key === 'parties.balance')?.details?.map((d) => [d.label, d.diff])).toEqual([['Party A', '1.00']])
    await prisma.party.update({ where: { id: party.id }, data: { openingBalance: '500' } })
    expect((await reconcileHistory(prisma, bizId, model)).passed).toBe(true)
  })

  it('is owner-only and keeps every row inside its own business', async () => {
    ctx.role = 'STAFF'
    redirects.length = 0
    const before = await prisma.payment.count({ where: { businessId: bizId } })
    expect(await run(() => act.importHistoryAction(idle, form(vyb)))).toBeUndefined()
    expect(redirects).toEqual(['/dashboard?error=owner-only'])
    ctx.role = 'OWNER'
    expect(await prisma.payment.count({ where: { businessId: bizId } })).toBe(before)
    for (const model of ['payment', 'purchasePayment', 'expense', 'loan', 'voucher'] as const) {
      expect(await (prisma[model] as unknown as { count: (a: object) => Promise<number> }).count({ where: { businessId: otherId } }), model).toBe(0)
    }
    // Allocations tie documents of the same business and the same party as the payment
    expect(await prisma.paymentAllocation.count({ where: { payment: { businessId: bizId }, invoice: { businessId: { not: bizId } } } })).toBe(0)
    expect(await prisma.purchasePaymentAllocation.count({ where: { payment: { businessId: bizId }, purchase: { businessId: { not: bizId } } } })).toBe(0)
    for (const a of await prisma.paymentAllocation.findMany({ where: { payment: { businessId: bizId } }, include: { payment: true, invoice: true } })) expect(a.payment.partyId).toBe(a.invoice.partyId)
    for (const a of await prisma.purchasePaymentAllocation.findMany({ where: { payment: { businessId: bizId } }, include: { payment: true, purchase: true } })) expect(a.payment.partyId).toBe(a.purchase.partyId)
    expect(await prisma.payment.count({ where: { businessId: bizId, party: { businessId: { not: bizId } } } })).toBe(0)
  })
})
