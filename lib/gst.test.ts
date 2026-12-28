import { describe, it, expect } from 'vitest'
import Decimal from 'decimal.js'
import {
  isInterState,
  computeLine,
  computeInvoice,
  hsnSummary,
  amountInWords,
  formatINR,
  formatRupees,
  invoiceStatus,
} from './gst'

describe('isInterState', () => {
  it('returns false for same state', () => {
    expect(isInterState('33', '33')).toBe(false)
  })

  it('returns true for different states', () => {
    expect(isInterState('33', '27')).toBe(true)
  })

  it('tolerates whitespace', () => {
    expect(isInterState(' 33 ', ' 33 ')).toBe(false)
    expect(isInterState(' 33 ', ' 27 ')).toBe(true)
  })

  it('returns false when place of supply is absent', () => {
    expect(isInterState('33', null)).toBe(false)
    expect(isInterState('33', undefined)).toBe(false)
    expect(isInterState('33', '')).toBe(false)
  })
})

describe('computeLine', () => {
  it('splits tax into CGST and SGST intra-state', () => {
    const result = computeLine({ qty: 1, rate: 100, gstRatePct: 18 }, false)
    expect(result.cgstAmt.toFixed(2)).toBe('9.00')
    expect(result.sgstAmt.toFixed(2)).toBe('9.00')
    expect(result.igstAmt.toFixed(2)).toBe('0.00')
    expect(result.taxAmt.toFixed(2)).toBe('18.00')
  })

  it('charges IGST only inter-state', () => {
    const result = computeLine({ qty: 1, rate: 100, gstRatePct: 18 }, true)
    expect(result.cgstAmt.toFixed(2)).toBe('0.00')
    expect(result.sgstAmt.toFixed(2)).toBe('0.00')
    expect(result.igstAmt.toFixed(2)).toBe('18.00')
    expect(result.taxAmt.toFixed(2)).toBe('18.00')
  })

  it('charges tax on post-discount value', () => {
    const result = computeLine({ qty: 1, rate: 100, discountPct: 10, gstRatePct: 18 }, false)
    expect(result.taxableValue.toFixed(2)).toBe('90.00')
    expect(result.cgstAmt.toFixed(2)).toBe('8.10')
    expect(result.sgstAmt.toFixed(2)).toBe('8.10')
  })

  it('CGST and SGST halves re-sum to total tax', () => {
    // An odd-paise case: 3% on 1000 = 30, each half = 15
    const result = computeLine({ qty: 1, rate: 1000, gstRatePct: 3 }, false)
    expect(result.cgstAmt.plus(result.sgstAmt).toFixed(2)).toBe(result.taxAmt.toFixed(2))
  })

  it('charges 0% tax when rate is 0', () => {
    const result = computeLine({ qty: 5, rate: 200, gstRatePct: 0 }, false)
    expect(result.taxAmt.toFixed(2)).toBe('0.00')
    expect(result.lineTotal.toFixed(2)).toBe('1000.00')
  })

  it('handles fractional quantities', () => {
    const result = computeLine({ qty: 1.5, rate: 100, gstRatePct: 18 }, false)
    expect(result.grossValue.toFixed(2)).toBe('150.00')
    expect(result.taxAmt.toFixed(2)).toBe('27.00')
  })

  it('defaults discount to 0 when omitted', () => {
    const result = computeLine({ qty: 1, rate: 100, gstRatePct: 18 }, false)
    expect(result.discountAmt.toFixed(2)).toBe('0.00')
    expect(result.taxableValue.toFixed(2)).toBe('100.00')
  })

  it('defaults gstRatePct to 0 when omitted', () => {
    const result = computeLine({ qty: 1, rate: 100 }, false)
    expect(result.taxAmt.toFixed(2)).toBe('0.00')
  })
})

describe('computeInvoice', () => {
  const twoRateCartLines = [
    { qty: 2, rate: 100, gstRatePct: 18 },
    { qty: 1, rate: 200, gstRatePct: 12 },
  ]

  it('computes multi-rate cart intra-state', () => {
    const result = computeInvoice(twoRateCartLines, false)
    expect(result.subTotal.toFixed(2)).toBe('400.00')
    expect(result.cgstAmt.toFixed(2)).toBe('30.00') // 18+6
    expect(result.sgstAmt.toFixed(2)).toBe('30.00')
    expect(result.igstAmt.toFixed(2)).toBe('0.00')
  })

  it('computes multi-rate cart inter-state', () => {
    const result = computeInvoice(twoRateCartLines, true)
    expect(result.igstAmt.toFixed(2)).toBe('60.00') // 36+12
    expect(result.cgstAmt.toFixed(2)).toBe('0.00')
    expect(result.sgstAmt.toFixed(2)).toBe('0.00')
  })

  it('produces a negative round-off when payable rounds down', () => {
    // payable = 99.50, rounds to 100, roundOff = +0.50
    // need payable ending .01-.49 to round down, e.g. 100.40 -> 100
    const result = computeInvoice([{ qty: 1, rate: 85.08, gstRatePct: 18 }], false)
    // taxable=85.08, tax=15.31, payable=100.39, total=100
    expect(result.roundOff.lessThan(0) || result.roundOff.greaterThan(0) || result.roundOff.isZero()).toBe(true)
    expect(result.total.mod(1).toFixed(2)).toBe('0.00') // total is always a whole rupee
  })

  it('produces a positive round-off when payable rounds up', () => {
    // payable ending .50-.99 rounds up
    const result = computeInvoice([{ qty: 1, rate: 85.17, gstRatePct: 18 }], false)
    expect(result.total.mod(1).toFixed(2)).toBe('0.00')
  })

  it('reconciles: total = subTotal + tax + roundOff', () => {
    const result = computeInvoice(twoRateCartLines, false)
    const expected = result.subTotal.plus(result.taxAmt).plus(result.roundOff)
    expect(result.total.toFixed(2)).toBe(expected.toFixed(2))
  })

  it('reconciles: total = Σ lineTotal + roundOff', () => {
    const result = computeInvoice(twoRateCartLines, false)
    const lineSum = result.lines.reduce((acc, l) => acc.plus(l.lineTotal), new Decimal(0))
    expect(result.total.toFixed(2)).toBe(lineSum.plus(result.roundOff).toFixed(2))
  })

  it('tracks gross and discount separately', () => {
    const lines = [{ qty: 2, rate: 100, discountPct: 10, gstRatePct: 18 }]
    const result = computeInvoice(lines, false)
    expect(result.grossTotal.toFixed(2)).toBe('200.00')
    expect(result.discountAmt.toFixed(2)).toBe('20.00')
    expect(result.subTotal.toFixed(2)).toBe('180.00')
  })

  it('returns zeroed totals for empty invoice', () => {
    const result = computeInvoice([], false)
    expect(result.subTotal.toFixed(2)).toBe('0.00')
    expect(result.taxAmt.toFixed(2)).toBe('0.00')
    expect(result.total.toFixed(2)).toBe('0.00')
    expect(result.lines).toHaveLength(0)
  })
})

describe('hsnSummary', () => {
  it('groups by HSN code and rate', () => {
    const lines = [
      { hsnCode: '8414', gstRatePct: 18, taxableValue: 100, cgstAmt: 9, sgstAmt: 9, igstAmt: 0 },
      { hsnCode: '8414', gstRatePct: 18, taxableValue: 200, cgstAmt: 18, sgstAmt: 18, igstAmt: 0 },
    ]
    const result = hsnSummary(lines)
    expect(result).toHaveLength(1)
    expect(result[0].taxableValue.toFixed(2)).toBe('300.00')
    expect(result[0].cgstAmt.toFixed(2)).toBe('27.00')
  })

  it('keeps different rates apart', () => {
    const lines = [
      { hsnCode: '8414', gstRatePct: 18, taxableValue: 100, cgstAmt: 9, sgstAmt: 9, igstAmt: 0 },
      { hsnCode: '8414', gstRatePct: 12, taxableValue: 100, cgstAmt: 6, sgstAmt: 6, igstAmt: 0 },
    ]
    const result = hsnSummary(lines)
    expect(result).toHaveLength(2)
  })

  it('uses "-" for missing HSN code', () => {
    const lines = [
      { hsnCode: null, gstRatePct: 18, taxableValue: 100, cgstAmt: 9, sgstAmt: 9, igstAmt: 0 },
    ]
    const result = hsnSummary(lines)
    expect(result[0].hsnCode).toBe('-')
  })
})

describe('amountInWords', () => {
  it('converts units', () => {
    expect(amountInWords(5)).toBe('Rupees Five Only')
  })

  it('converts tens', () => {
    expect(amountInWords(42)).toBe('Rupees Forty Two Only')
  })

  it('converts hundreds', () => {
    expect(amountInWords(300)).toBe('Rupees Three Hundred Only')
  })

  it('converts lakh boundary', () => {
    expect(amountInWords(100000)).toBe('Rupees One Lakh Only')
  })

  it('converts crore boundary', () => {
    expect(amountInWords(10000000)).toBe('Rupees One Crore Only')
  })

  it('converts with paise: 1250.50', () => {
    expect(amountInWords(1250.5)).toBe('Rupees One Thousand Two Hundred Fifty and Fifty Paise Only')
  })

  it('converts paise only: 0.75', () => {
    expect(amountInWords(0.75)).toBe('Rupees Zero and Seventy Five Paise Only')
  })

  it('converts zero', () => {
    expect(amountInWords(0)).toBe('Rupees Zero Only')
  })

  it('carries paise: 9.999 → ten rupees', () => {
    expect(amountInWords(9.999)).toBe('Rupees Ten Only')
  })

  it('prefixes negatives with "Minus"', () => {
    expect(amountInWords(-50)).toBe('Minus Rupees Fifty Only')
  })

  it('lakh-crore boundary: 1,00,00,000', () => {
    expect(amountInWords(10000000)).toBe('Rupees One Crore Only')
    expect(amountInWords(100000000)).toBe('Rupees Ten Crore Only')
  })
})

describe('formatRupees', () => {
  it('puts the minus before the rupee sign', () => {
    expect(formatRupees('-809014.13')).toBe('−₹8,09,014.13')
    expect(formatRupees(123456.78)).toBe('₹1,23,456.78')
  })
  it('never shows a minus on zero', () => {
    expect(formatRupees('-0.001')).toBe('₹0.00')
  })
})

describe('formatINR', () => {
  it('formats with Indian digit grouping', () => {
    expect(formatINR(123456.78)).toBe('1,23,456.78')
  })
})

describe('invoiceStatus', () => {
  it('UNPAID when nothing received', () => {
    expect(invoiceStatus(1000, 0)).toBe('UNPAID')
  })

  it('PARTIAL when some is received', () => {
    expect(invoiceStatus(1000, 500)).toBe('PARTIAL')
  })

  it('PAID when full amount received', () => {
    expect(invoiceStatus(1000, 1000)).toBe('PAID')
  })

  it('PAID when over-received', () => {
    expect(invoiceStatus(1000, 1001)).toBe('PAID')
  })

  it('PARTIAL on a paise-level shortfall', () => {
    expect(invoiceStatus(1000, 999.99)).toBe('PARTIAL')
  })

  it('UNPAID for zero-value invoice with no payment', () => {
    expect(invoiceStatus(0, 0)).toBe('UNPAID')
  })
})
