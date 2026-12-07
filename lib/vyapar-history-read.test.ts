import { describe, it, expect } from 'vitest'
import { readVyaparHistory, TXN } from './vyapar-history-read'
import { VyaparBackupError } from './vyapar-backup'
import { makeHistoryVyb, makeHistoryVypBytes, HISTORY_EXPECTED } from '../tests/vyb-history-fixture'
import { makeVyb } from '../tests/vyb-fixture'

describe('readVyaparHistory', () => {
  it('reads every document group with its totals', async () => {
    const h = await readVyaparHistory(await makeHistoryVyb())
    expect(h.firmName).toBe('Test Firm')
    expect(h.userVersion).toBe(110)
    expect(h.backupRange).toEqual({ from: '2026-04-01', to: '2026-06-02' })
    expect(h.totals.sales).toEqual({ count: 5, total: HISTORY_EXPECTED.liveSales })
    expect(h.totals.cancelledSales).toEqual({ count: 1, total: HISTORY_EXPECTED.cancelledSales })
    expect(h.totals.purchases).toEqual({ count: 3, total: HISTORY_EXPECTED.purchases })
    expect(h.totals.creditNotes).toEqual({ count: 2, total: HISTORY_EXPECTED.creditNotes })
    expect(h.totals.debitNotes).toEqual({ count: 2, total: HISTORY_EXPECTED.debitNotes })
    expect([h.estimates.length, h.proformas.length, h.saleOrders.length, h.challans.length]).toEqual([1, 1, 1, 1])
    expect(h.sales.every((d) => d.type === TXN.SALE)).toBe(true)
  })

  it('reads numbers, header extras and line fields', async () => {
    const h = await readVyaparHistory(await makeHistoryVyb())
    const s1 = h.sales.find((d) => d.txnId === 1)!
    expect(s1).toMatchObject({ number: 'INV-1011', prefix: 'INV-101', sequence: '1', partyId: 1, date: '2026-04-02', total: '118.00' })
    expect(s1.lines).toEqual([expect.objectContaining({ itemId: 1, qty: '2', price: '50', taxAmount: '18', taxRate: '18', igst: false })])
    const s2 = h.sales.find((d) => d.txnId === 2)!
    expect(s2.extras[0]).toMatchObject({ name: 'Shipping', amount: '5' })
    expect(s2.placeOfSupply).toBe('Tamil Nadu')
    expect(s2.lines[0]).toMatchObject({ discountAmount: '3', discountPercent: '10' })
    const s3 = h.sales.find((d) => d.txnId === 3)!
    expect(s3).toMatchObject({ discountAmount: '40', cash: '100', balance: '260', description: 'Test note' })
    const s4 = h.sales.find((d) => d.txnId === 4)!
    expect(s4).toMatchObject({ taxAmount: '36', taxRate: '18', taxPercent: '18' })
    expect(h.sales.find((d) => d.txnId === 5)!.roundOff).toBe('0.4')
    expect(h.cancelledSales[0]).toMatchObject({ number: 'INV-1016', type: TXN.CANCELLED_SALE })
    expect(h.purchases.find((d) => d.txnId === 10)!.number).toBe('')
    expect(h.purchases.find((d) => d.txnId === 11)).toMatchObject({ number: 'B-77' })
    expect(h.debitNotes.every((d) => d.number === '')).toBe(true)
    const cn1 = h.creditNotes.find((d) => d.txnId === 20)!
    expect(cn1).toMatchObject({ number: 'SR-1011', returnRefNumber: 'INV-1011' })
    expect(h.creditNotes.find((d) => d.txnId === 21)!.lines).toEqual([])
    expect(h.estimates[0]).toMatchObject({ number: 'EST-1011', status: 4, taxAmount: '27', dueDate: '2026-05-20' })
    expect(h.proformas[0]).toMatchObject({ number: 'PRO-1012', status: 2 })
    expect(h.saleOrders[0].number).toBe('SO-1011')
    expect(h.challans[0].number).toBe('DC-1011')
  })

  it('derives party openings and types, and keeps the current balance apart', async () => {
    const h = await readVyaparHistory(await makeHistoryVyb())
    const byId = new Map(h.parties.map((p) => [p.nameId, p]))
    expect(h.parties).toHaveLength(4)
    expect(byId.get(1)).toMatchObject({ opening: '500.00', openingDate: '2026-04-01', currentBalance: '430', type: 'CUSTOMER', stateCode: '33' })
    expect(byId.get(2)).toMatchObject({ opening: '-300.00', type: 'SUPPLIER' })
    expect(byId.get(3)).toMatchObject({ opening: '0.00', type: 'BOTH' })
    expect(byId.get(4)).toMatchObject({ type: 'CUSTOMER' })
  })

  it('reads items, opening stock, adjustments and the service item aside', async () => {
    const h = await readVyaparHistory(await makeHistoryVyb())
    expect(h.items.map((i) => i.name)).toEqual(['Item X', 'Item Y', 'Item Z', 'Item W'])
    expect(h.items[0]).toMatchObject({ hsn: '8536', gstRatePct: '18', unit: 'PCS', fileQty: '18' })
    expect(h.nonGoodsItemNames[5]).toBe('Service S')
    expect(h.openingStock).toEqual([{ itemId: 4, qty: '5', value: '100', date: '2026-04-01' }])
    expect(h.adjustments.map((a) => [a.kind, a.qty, a.atPrice])).toEqual([['ADD', '2', '0'], ['REDUCE', '1', '0'], ['ADD', '1', '30']])
  })

  it('carries links, payments, expenses, loans, cash and adjustments through', async () => {
    const h = await readVyaparHistory(await makeHistoryVyb())
    expect(h.txnLinks).toHaveLength(9)
    expect(h.txnLinks[0]).toEqual({ id: 1, txn1: 40, txn2: 1, amount: '118', type1: 3, type2: 1 })
    expect(h.paymentMappings).toHaveLength(2)
    expect(h.linkedTxns.map((l) => [l.source, l.destination])).toEqual([[32, 1], [33, 4], [30, 4]])
    expect(h.paymentsIn.map((p) => p.txnId)).toEqual([40, 43, 44, 47])
    expect(h.paymentsIn[0]).toMatchObject({ txnId: 40, partyId: 1, amount: '200', number: 'PAY-1011', description: 'g pay' })
    expect(h.paymentsOut.map((p) => [p.txnId, p.amount])).toEqual([[41, '100'], [45, '600'], [46, '50']])
    expect(h.expenses.map((e) => [e.txnId, e.total])).toEqual([[42, '80.00'], [48, '20.00'], [49, '15.00']])
    expect(h.expenses[0]).toMatchObject({ categoryName: 'Category 1', lines: [expect.objectContaining({ itemName: 'Service S', total: '80' })] })
    expect(h.loanAccounts[0]).toMatchObject({ name: 'Loan 1', lender: 'Test Lender', opening: '5000.00', termMonths: 12 })
    expect(h.loanTxns).toHaveLength(6)
    expect(h.loanTxns.find((t) => t.type === 43)).toMatchObject({ principal: '400', interest: '50' })
    expect(h.cashAdjustments.map((a) => [a.type, a.amount])).toEqual([[19, '1000'], [20, '200']])
    expect(h.cash).toEqual({ name: 'Cash', opening: '100.50', date: '2026-04-01' })
  })

  it('refuses a wrong version and a backup missing a history table', async () => {
    await expect(readVyaparHistory(await makeHistoryVyb({ userVersion: 7 }))).rejects.toThrow(/unsupported Vyapar version/)
    // The master-only fixture has no kb_lineitems: refused, never guessed
    await expect(readVyaparHistory(await makeVyb())).rejects.toBeInstanceOf(VyaparBackupError)
    await expect(readVyaparHistory(await makeVyb())).rejects.toThrow(/unsupported Vyapar version/)
    expect((await makeHistoryVypBytes()).length).toBeGreaterThan(0)
  })
})
