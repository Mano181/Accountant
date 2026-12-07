import 'dotenv/config'
import { describe, it, expect } from 'vitest'
import Decimal from 'decimal.js'
import { buildReport, expectedFromModel, type Actual, type Expected } from './vyapar-history-check'
import { readVyaparHistory } from './vyapar-history-read'
import { makeHistoryVyb } from '../tests/vyb-history-fixture'

const D = (v: Decimal.Value) => new Decimal(v)

/** An Actual that matches the expectation exactly, so a test can break one figure at a time. */
function matching(e: Expected): Actual {
  return {
    partyNet: new Map(e.parties.map((p) => [p.nameId, p.amount])),
    items: new Map(e.items.map((i) => [i.itemId, { qty: i.qty, value: i.value }])),
    docs: e.docs, months: e.months, paymentsIn: e.paymentsIn, paymentsOut: e.paymentsOut, cashAtSale: e.cashAtSale, cashAtPurchase: e.cashAtPurchase,
    unallocated: e.unallocated, saleStatus: e.saleStatus, purchaseStatus: e.purchaseStatus, gst: e.gst, expenses: e.expenses, cash: e.cash,
    loans: new Map(e.loans.map((l) => [l.accountId, l.outstanding])), trialDifference: D(0), ledgerProblems: 0,
    balanceSheet: [{ date: '2026-04-01', difference: D(0) }, { date: '2026-12-31', difference: D(0) }, { date: '2027-01-01', difference: D(0) }],
  }
}

describe('expectedFromModel', () => {
  it('computes Vyapar\'s figures from the parsed file', async () => {
    const e = expectedFromModel(await readVyaparHistory(await makeHistoryVyb()))
    expect(e.parties.map((p) => p.amount.toFixed(2))).toEqual(['430.00', '-248.00', '165.00', '-64.00'])
    expect([e.receivable.count, e.receivable.total.toFixed(2), e.payable.count, e.payable.total.toFixed(2)]).toEqual([2, '595.00', 2, '312.00'])
    expect(e.totalValue.toFixed(2)).toBe('620.00')
    expect(e.docs.sales).toEqual({ count: 5, total: D('846.00') })
    expect([e.paymentsIn.count, e.paymentsIn.total.toNumber(), e.paymentsOut.total.toNumber()]).toEqual([4, 600, 750])
    expect([e.cashAtSale.total.toNumber(), e.cashAtPurchase.total.toNumber()]).toEqual([100, 100])
    expect([e.vyaparUnused.in.count, e.vyaparUnused.in.total.toNumber()]).toEqual([2, 82 + 300])
    expect([e.unallocated.in.toNumber(), e.unallocated.out.toNumber()]).toEqual([64 + 40, 2 + 50])
    expect(e.saleStatus).toEqual({ PAID: 3, PARTIAL: 2, UNPAID: 0 })
    expect(e.gst.output.toNumber()).toBe(18 + 36)
    expect(e.expenses).toEqual({ count: 3, total: D('115.00') })
    expect(e.cash.toNumber()).toBe(5385.5)
    expect(e.loans.map((l) => l.outstanding.toNumber())).toEqual([5000 + 300 - 400, 0])
    expect([...e.months.sales.keys()]).toEqual(['2026-04', '2026-05'])
  })

  it('the spread changes only what depends on it', async () => {
    const m = await readVyaparHistory(await makeHistoryVyb())
    const flat = expectedFromModel(m, false), spread = expectedFromModel(m, true)
    expect(flat.saleStatus.PAID).toBeLessThan(spread.saleStatus.PAID)
    expect(flat.unallocated.in.toNumber()).toBeGreaterThan(spread.unallocated.in.toNumber())
    expect(flat.docs).toEqual(spread.docs)
  })
})

describe('buildReport', () => {
  it('marks every row OK when the app matches, with INFO only where there is no exact expectation', async () => {
    const e = expectedFromModel(await readVyaparHistory(await makeHistoryVyb()))
    const r = buildReport(e, matching(e))
    expect(r.rows.filter((x) => x.status === 'DIFF')).toEqual([])
    expect(r.passed).toBe(true)
    expect(r.rows.filter((x) => x.status === 'INFO').map((x) => x.key).sort()).toEqual(['cash.position', 'netting.skipped'])
    expect(r.ok + r.diff + r.info).toBe(r.rows.length)
    expect(new Set(r.rows.map((x) => x.key)).size).toBe(r.rows.length)
  })

  it('flags a party balance, a stock quantity, a month and a ledger problem, each with its numbers', async () => {
    const e = expectedFromModel(await readVyaparHistory(await makeHistoryVyb()))
    const a = matching(e)
    a.partyNet.set(1, D(431))
    a.items.set(1, { qty: D(17), value: a.items.get(1)!.value })
    a.months = { sales: new Map(a.months.sales).set('2026-04', { count: 9, total: D(1) }), purchases: a.months.purchases }
    a.ledgerProblems = 2
    const r = buildReport(e, a)
    const by = Object.fromEntries(r.rows.map((x) => [x.key, x]))
    expect(r.passed).toBe(false)
    expect(by['parties.balance']).toMatchObject({ status: 'DIFF', expected: '4', actual: '3', diff: '-1' })
    expect(by['parties.balance'].details).toEqual([{ ref: '1', label: 'Party A', expected: '430.00', actual: '431.00', diff: '1.00' }])
    expect(by['stock.qty.items']).toMatchObject({ status: 'DIFF', diff: '-1' })
    expect(by['stock.qty.total'].status).toBe('DIFF')
    expect(by['months.sales.2026-04'].status).toBe('DIFF')
    expect(by['ledger.verify']).toMatchObject({ status: 'DIFF', actual: '2' })
    expect(by['receivable.total']).toMatchObject({ status: 'DIFF', diff: '1.00' })
  })

  it('allows a rupee of GST rounding but not more, and never fails the cash row', async () => {
    const e = expectedFromModel(await readVyaparHistory(await makeHistoryVyb()))
    const a = matching(e)
    a.gst = { output: e.gst.output.plus('0.07'), input: e.gst.input.plus(5) }
    a.cash = e.cash.plus(1234)
    const by = Object.fromEntries(buildReport(e, a).rows.map((x) => [x.key, x]))
    expect(by['gst.output'].status).toBe('OK')
    expect(by['gst.input'].status).toBe('DIFF')
    expect(by['cash.position']).toMatchObject({ status: 'INFO', diff: '1234.00' })
  })
})
