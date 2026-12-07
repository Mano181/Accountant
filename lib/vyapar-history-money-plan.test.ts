import { describe, it, expect } from 'vitest'
import Decimal from 'decimal.js'
import { planLinks, simulateMoney, spreadAdvances, paidStatus } from './vyapar-history-money-plan'
import { readVyaparHistory } from './vyapar-history-read'
import { makeHistoryVyb } from '../tests/vyb-history-fixture'

const D = (v: Decimal.Value) => new Decimal(v)

describe('spreadAdvances', () => {
  it('pays the oldest document first and never exceeds a payment or a due', () => {
    const r = spreadAdvances([{ id: 'p1', free: D(50) }, { id: 'p2', free: D(100) }], [{ id: 'a', due: D(30) }, { id: 'b', due: D(60) }])
    expect(r.allocations.map((x) => [x.paymentId, x.docId, x.amount.toNumber()])).toEqual([['p1', 'a', 30], ['p1', 'b', 20], ['p2', 'b', 40]])
    expect(r.remaining.get('p1')!.toNumber()).toBe(0)
    expect(r.remaining.get('p2')!.toNumber()).toBe(60) // bigger than all dues: the rest stays unallocated
  })
  it('does nothing without dues or free money', () => {
    expect(spreadAdvances([{ id: 'p', free: D(10) }], []).allocations).toEqual([])
    expect(spreadAdvances([], [{ id: 'a', due: D(10) }]).allocations).toEqual([])
    expect(spreadAdvances([{ id: 'p', free: D(0) }], [{ id: 'a', due: D(10) }]).allocations).toEqual([])
  })
})

describe('planLinks and simulateMoney on the fixture', () => {
  it('reads links in either direction, reserves opening links and reports netting', async () => {
    const m = await readVyaparHistory(await makeHistoryVyb())
    const plan = planLinks(m)
    expect(plan.paymentAllocs.map((a) => [a.sourceTxn, a.docTxn, a.amount.toNumber()])).toEqual([[40, 1, 118], [44, 3, 60], [45, 11, 500]])
    expect(plan.noteAllocs.map((a) => [a.sourceTxn, a.docTxn, a.amount.toNumber()])).toEqual([[20, 5, 25], [22, 10, 20]])
    expect([...plan.reservedPayment].map(([k, v]) => [k, v.toNumber()])).toEqual([[46, 50], [47, 40]])
    expect([...plan.reservedNote].map(([k, v]) => [k, v.toNumber()])).toEqual([[21, 10]])
    expect([plan.netting.count, plan.netting.amount.toNumber()]).toEqual([1, 40])
    expect(plan.issues).toEqual({})
  })

  it('clips a link larger than the payment or the document, and refuses another party\'s document', async () => {
    const m = await readVyaparHistory(await makeHistoryVyb())
    m.txnLinks.push({ id: 99, txn1: 40, txn2: 2, amount: '500', type1: 3, type2: 1 }) // 82 left on the payment, 32 due on sale 2
    m.txnLinks.push({ id: 100, txn1: 43, txn2: 1, amount: '5', type1: 3, type2: 1 }) // payment of D to A's sale
    const plan = planLinks(m)
    expect(plan.paymentAllocs.find((a) => a.docTxn === 2)!.amount.toNumber()).toBe(32)
    expect(plan.issues).toEqual({ linkClipped: 1, linkOtherParty: 1 })
  })

  it('without spreading, paid amounts are cash at the time plus the links', async () => {
    const m = await readVyaparHistory(await makeHistoryVyb())
    const s = simulateMoney(m, false)
    expect(m.sales.map((d) => [d.txnId, paidStatus(d.total, s.salePaid.get(d.txnId)!)])).toEqual([[1, 'PAID'], [2, 'UNPAID'], [3, 'PARTIAL'], [4, 'UNPAID'], [5, 'PARTIAL']])
    expect(s.spreadIn.toNumber()).toBe(0)
    expect(s.unallocated.get(43)!.toNumber()).toBe(300)
  })

  it('with spreading, advances fill open invoices and leave the true excess', async () => {
    const m = await readVyaparHistory(await makeHistoryVyb())
    const s = simulateMoney(m, true)
    expect(m.sales.map((d) => [d.txnId, paidStatus(d.total, s.salePaid.get(d.txnId)!)])).toEqual([[1, 'PAID'], [2, 'PAID'], [3, 'PARTIAL'], [4, 'PAID'], [5, 'PARTIAL']])
    expect(s.unallocated.get(43)!.toNumber()).toBe(64)
    expect(s.unallocated.get(47)!.toNumber()).toBe(40) // linked to an opening: reserved, not spread
    expect([s.spreadIn.toNumber(), s.spreadOut.toNumber()]).toEqual([82 + 236, 98 + 100])
  })
})
