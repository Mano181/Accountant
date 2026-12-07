import 'dotenv/config'
import { describe, it, expect } from 'vitest'
import { decodeRunOptions, DEFAULT_RUN_OPTIONS, encodeRunOptions, inferStateCode, overallPercent, pausingProgress, StepPause } from './vyapar-history-run'
import { areaOf, groupReport, mismatchRows } from './vyapar-history-view'
import type { CheckReport, CheckRow } from './vyapar-history-check'
import type { VyaparHistory } from './vyapar-history-read'

describe('run options', () => {
  it('round-trips and defaults to the owner decisions', () => {
    const o = { spreadAdvances: false, zeroTaxAsNonGst: true, matchVyaparStockValue: false }
    expect(decodeRunOptions(encodeRunOptions(o))).toEqual(o)
    expect(decodeRunOptions(null)).toEqual(DEFAULT_RUN_OPTIONS)
    expect(decodeRunOptions('junk')).toEqual(DEFAULT_RUN_OPTIONS)
  })
})

describe('overallPercent', () => {
  it('starts at 0, ends at 100 and never goes backwards through the phases', () => {
    expect(overallPercent(null)).toBe(0)
    const seq = ['parties', 'items', 'accounts', 'documents', 'finish', 'payments', 'notes', 'advances', 'expenses', 'loans', 'adjustments', 'revaluation', 'ledger']
    let last = -1
    for (const phase of seq) {
      const half = overallPercent({ phase, done: 1, total: 2 }), full = overallPercent({ phase, done: 2, total: 2 })
      expect(half).toBeGreaterThanOrEqual(last)
      expect(full).toBeGreaterThanOrEqual(half)
      last = full
    }
    expect(last).toBe(100)
    expect(overallPercent({ phase: 'nonsense', done: 1, total: 1 })).toBe(0)
  })
})

describe('pausingProgress', () => {
  it('pauses after the deadline, except on the closing reports, and records every report', async () => {
    let t = 0
    const seen: string[] = []
    const hook = pausingProgress(100, () => t, (p) => seen.push(p.phase))
    await hook({ phase: 'parties', done: 1, total: 2 })
    t = 101
    await expect(hook({ phase: 'documents', done: 1, total: 9 })).rejects.toThrow(StepPause)
    await expect(hook({ phase: 'finish', done: 9, total: 9 })).resolves.toBeUndefined()
    await expect(hook({ phase: 'ledger', done: 0, total: 1 })).rejects.toThrow(StepPause)
    await expect(hook({ phase: 'ledger', done: 1, total: 1 })).resolves.toBeUndefined()
    expect(seen).toHaveLength(5)
    // nothing new written yet (a resumed run passing over finished chunks): keep going
    const slow = pausingProgress(0, () => 5, () => {}, () => false)
    await expect(slow({ phase: 'documents', done: 1, total: 9 })).resolves.toBeUndefined()
  })
})

const row = (key: string, status: CheckRow['status'], extra: Partial<CheckRow> = {}): CheckRow => ({ key, label: key, expected: '1.00', actual: '2.00', diff: '1.00', status, ...extra })

describe('report grouping', () => {
  it('puts every row key in an area', () => {
    const keys: Record<string, string> = {
      'parties.balance': 'Parties', 'receivable.total': 'Parties', 'payable.count': 'Parties', 'stock.qty.items': 'Stock',
      'docs.sales.count': 'Sales', 'docs.creditNotes.total': 'Sales', 'docs.estimates.count': 'Sales', 'months.sales.2026-04': 'Sales', 'status.sales.PAID': 'Sales',
      'docs.purchases.total': 'Purchases', 'docs.debitNotes.count': 'Purchases', 'months.purchases.2026-04': 'Purchases', 'status.purchases.UNPAID': 'Purchases',
      'payments.in.total': 'Payments', 'advances.out': 'Payments', 'netting.skipped': 'Payments', 'expenses.total': 'Expenses & loans', 'loans.1': 'Expenses & loans',
      'gst.output': 'GST', 'cash.position': 'Cash', 'ledger.trial': 'Books integrity', 'books.balanceSheet.2026-04-01': 'Books integrity',
    }
    for (const [k, area] of Object.entries(keys)) expect(areaOf(k), k).toBe(area)
    expect(groupReport([row('gst.output', 'OK'), row('stock.qty.total', 'OK')]).map((g) => g.area)).toEqual(['Stock', 'GST'])
  })

  it('lists only differing rows, with their details, as plain numbers', () => {
    const report: CheckReport = {
      rows: [row('gst.output', 'OK'), row('cash.position', 'INFO'), row('parties.balance', 'DIFF', { details: [{ ref: '1', label: 'A, "B"', expected: '5.00', actual: '4.00', diff: '-1.00' }] })],
      ok: 1, diff: 1, info: 1, passed: false,
    }
    expect(mismatchRows(report)).toEqual([
      ['Parties', 'parties.balance', '', '1.00', '2.00', '1.00', ''],
      ['Parties', 'parties.balance', 'A, "B"', '5.00', '4.00', '-1.00', ''],
    ])
  })
})

describe('inferStateCode', () => {
  const sale = (placeOfSupply: string) => ({ placeOfSupply }) as VyaparHistory['sales'][number]
  it('takes the state most sales are supplied to', () => {
    expect(inferStateCode({ sales: [sale('33-Tamil Nadu'), sale('33-Tamil Nadu'), sale('29-Karnataka')] } as VyaparHistory)).toBe('33')
    expect(inferStateCode({ sales: [sale('')] } as VyaparHistory)).toBe('')
  })
})
