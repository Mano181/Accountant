import { describe, it, expect } from 'vitest'
import { documentNumber, estimateStatus, legacySequence, mapDocument, nextEstimateCounter, orderStatusOf, type MapContext } from './vyapar-history-map'
import type { HistoryDoc, HistoryLine } from './vyapar-history-read'

const ctx: MapContext = {
  businessState: '34',
  items: new Map([[1, { name: 'Item One', hsn: '8536', unit: 'NOS' }], [2, { name: 'Item Two', hsn: '', unit: 'PCS' }]]),
  noItemsText: 'Sales return (no items)',
}
const line = (o: Partial<HistoryLine> = {}): HistoryLine => ({
  itemId: 1, qty: '1', price: '100', discountAmount: '0', discountPercent: '0', taxAmount: '0', taxRate: '0', igst: false, total: '100', unit: '', description: '', ...o,
})
const doc = (o: Partial<HistoryDoc> = {}): HistoryDoc => ({
  txnId: 7, type: 1, date: '2026-04-01', partyId: 1, cash: '0', balance: '100', total: '100.00', dueDate: null, description: '', paymentTypeId: null,
  paymentReference: '', number: 'INV-1017', prefix: 'INV-101', sequence: '7', status: 1, paymentStatus: 1, discountAmount: '0', discountPercent: '0',
  taxAmount: '0', taxPercent: '0', taxRate: '0', taxIgst: false, extras: [], roundOff: '0', taxInclusive: 2, placeOfSupply: '', returnRefNumber: '',
  ewayBillNo: '', reverseCharge: false, lines: [line()], ...o,
})
const extra = (name: string, amount: string, o: object = {}) => ({ name, amount, taxAmount: '0', taxRate: '0', igst: false, ...o })

describe('mapDocument', () => {
  it('maps a plain line to a non-GST document with the stored total', () => {
    const m = mapDocument(doc(), ctx)
    expect(m.isGst).toBe(false)
    expect(m.total.toFixed(2)).toBe('100.00')
    expect(m.roundOff.toFixed(2)).toBe('0.00')
    expect(m.lines).toEqual([{ itemId: 1, description: 'Item One', hsnCode: '8536', qty: '1', unit: 'NOS', rate: '100', discountPct: '0', gstRatePct: '0' }])
    expect(m.placeOfSupplyState).toBe('34')
    expect(m.interState).toBe(false)
  })

  it('treats a line discount typed as an amount as the exact percent', () => {
    const m = mapDocument(doc({ total: '90.00', lines: [line({ discountAmount: '10', total: '90' })] }), ctx)
    expect(m.totals.subTotal.toFixed(2)).toBe('90.00')
    expect(m.total.toFixed(2)).toBe('90.00')
    expect(m.roundOff.toFixed(2)).toBe('0.00')
  })

  it('trusts the stored line total when the price and discount disagree with it', () => {
    // Price 100, no discount stored, but Vyapar charged 34 + 18% GST: a 66% discount it did not keep on the line
    const m = mapDocument(doc({ total: '40.12', lines: [line({ taxAmount: '6.12', taxRate: '18', total: '40.12' })] }), ctx)
    expect(m.totals.subTotal.toFixed(2)).toBe('34.00')
    expect(m.totals.cgstAmt.plus(m.totals.sgstAmt).toFixed(2)).toBe('6.12')
    expect(m.roundOff.toFixed(2)).toBe('0.00')
    expect(m.issues).toContain('lineTotalUsed')
  })

  it('leaves a line alone when its own fields agree with its total', () => {
    const m = mapDocument(doc({ total: '90.00', lines: [line({ discountPercent: '10', total: '90' })] }), ctx)
    expect(m.lines[0].discountPct).toBe('10')
    expect(m.issues).not.toContain('lineTotalUsed')
  })

  it('makes a taxed document a GST invoice with the line rate', () => {
    const m = mapDocument(doc({ total: '118.00', lines: [line({ taxAmount: '18', taxRate: '18', total: '118' })] }), ctx)
    expect(m.isGst).toBe(true)
    expect(m.totals.cgstAmt.toFixed(2)).toBe('9.00')
    expect(m.totals.sgstAmt.toFixed(2)).toBe('9.00')
    expect(m.roundOff.toFixed(2)).toBe('0.00')
  })

  it('uses IGST when the tax code is IGST, whatever the place of supply says', () => {
    const m = mapDocument(doc({ total: '118.00', lines: [line({ taxAmount: '18', taxRate: '18', igst: true, total: '118' })] }), ctx)
    expect(m.interState).toBe(true)
    expect(m.totals.igstAmt.toFixed(2)).toBe('18.00')
    expect(m.issues).toContain('taxCodeDiffersFromPlace')
  })

  it('folds document discount, document-level GST and shipping into lines and keeps the total', () => {
    const m = mapDocument(doc({
      lines: [line({ qty: '2', price: '100', total: '200' })], discountAmount: '20', discountPercent: '10', taxAmount: '32.4', taxPercent: '18', taxRate: '18',
      extras: [extra('Shipping', '15'), extra('', '0'), extra('', '0')], total: '227.00', roundOff: '-0.4',
    }), ctx)
    expect(m.lines.map((l) => [l.description, l.rate, l.gstRatePct])).toEqual([['Item One', '100', '18'], ['Discount', '-20', '18'], ['Shipping', '15', '0']])
    expect(m.totals.subTotal.toFixed(2)).toBe('195.00')
    expect(m.totals.taxAmt.toFixed(2)).toBe('32.40')
    expect(m.roundOff.toFixed(2)).toBe('-0.40')
    expect(m.total.toFixed(2)).toBe('227.00')
    expect(m.isGst).toBe(true)
  })

  it('folds a discount on a zero-tax document at 0%', () => {
    const m = mapDocument(doc({ lines: [line({ price: '200', total: '200' })], discountAmount: '20', total: '180.00' }), ctx)
    expect(m.lines[1]).toMatchObject({ description: 'Discount', rate: '-20', gstRatePct: '0' })
    expect(m.roundOff.toFixed(2)).toBe('0.00')
  })

  it('taxes an extra charge only when it carried tax', () => {
    const m = mapDocument(doc({ extras: [extra('Packaging', '50', { taxAmount: '9', taxRate: '18' })], total: '159.00' }), ctx)
    expect(m.lines[1]).toMatchObject({ description: 'Packaging', gstRatePct: '18' })
    expect(m.totals.taxAmt.toFixed(2)).toBe('9.00')
    expect(m.total.toFixed(2)).toBe('159.00')
    expect(m.issues).toContain('extraChargeTaxed')
  })

  it('maps an amount-only return to one line', () => {
    const m = mapDocument(doc({ type: 21, lines: [], total: '250.00' }), ctx)
    expect(m.lines).toEqual([{ itemId: null, description: 'Sales return (no items)', hsnCode: null, qty: '1', unit: 'PCS', rate: '250', discountPct: '0', gstRatePct: '0' }])
    expect(m.total.toFixed(2)).toBe('250.00')
    expect(m.issues).toContain('amountOnly')
  })

  it('sets roundOff to stored total minus the computed payable and reports a big one', () => {
    const m = mapDocument(doc({ total: '103.00' }), ctx)
    expect(m.roundOff.toFixed(2)).toBe('3.00')
    expect(m.issues).toContain('roundOffOver1')
    expect(mapDocument(doc({ total: '110.00' }), ctx).issues).toContain('roundOffOver5')
    expect(mapDocument(doc({ total: '100.40' }), ctx).roundOff.toFixed(2)).toBe('0.40')
  })

  it('stores a fractional stored total exactly', () => {
    expect(mapDocument(doc({ total: '100.40' }), ctx).total.toFixed(2)).toBe('100.40')
  })

  it('reads the place of supply, defaulting to the business state', () => {
    expect(mapDocument(doc({ placeOfSupply: 'Tamil Nadu' }), ctx)).toMatchObject({ placeOfSupplyState: '33', interState: true })
    expect(mapDocument(doc({ placeOfSupply: 'Puducherry' }), ctx)).toMatchObject({ placeOfSupplyState: '34', interState: false })
    expect(mapDocument(doc({ placeOfSupply: 'Nowhere' }), ctx).issues).toContain('placeOfSupplyUnknown')
  })

  it('turns a line whose item was not imported into free text', () => {
    const m = mapDocument(doc({ lines: [line({ itemId: 99, description: 'Old thing' })] }), ctx)
    expect(m.lines[0]).toMatchObject({ itemId: null, description: 'Old thing' })
    expect(m.issues).toContain('lineItemNotImported')
  })

  it('uses the line unit over the item unit and 0 decimals-safe quantities', () => {
    const m = mapDocument(doc({ total: '25.00', lines: [line({ qty: '2.5', price: '10', unit: 'KGS', total: '25' })] }), ctx)
    expect(m.lines[0]).toMatchObject({ qty: '2.5', unit: 'KGS' })
  })
})

describe('numbering helpers', () => {
  it('keeps the Vyapar number verbatim and makes a synthetic one when there is none', () => {
    expect(documentNumber({ number: 'INV-1017', txnId: 1 })).toBe('INV-1017')
    expect(documentNumber({ number: '', txnId: 42 })).toBe('VYP-42')
  })
  it('reads a plain integer sequence only', () => {
    expect(legacySequence({ sequence: '530' })).toBe(530)
    expect(legacySequence({ sequence: 'A5' })).toBeNull()
  })
  it('continues the estimate counter after the highest legacy number', () => {
    const d = (prefix: string, sequence: string) => ({ prefix, sequence })
    expect(nextEstimateCounter('EST-', [d('EST-101', '1'), d('EST-101', '40'), d('EST-101', '9')])).toBe(10141)
    expect(nextEstimateCounter('EST-', [d('XYZ', '1')])).toBeNull()
  })
  it('maps document statuses', () => {
    expect(estimateStatus(4)).toBe('ACCEPTED')
    expect(estimateStatus(2)).toBe('SENT')
    expect(orderStatusOf(4)).toBe('CLOSED')
    expect(orderStatusOf(2)).toBe('OPEN')
  })
})
