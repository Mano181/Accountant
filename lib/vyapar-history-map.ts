import Decimal from 'decimal.js'
import { computeInvoice, isInterState, money, type InvoiceTotals } from './gst'
import { stateOf } from './vyapar-import'
import type { HistoryDoc, HistoryLine } from './vyapar-history-read'

/**
 * Turning a Vyapar document into this app's document input. Pure: no database.
 *
 * Vyapar's total is `sum(qty*price - line discount + line tax) - document discount + document tax + extra charges + round-off`.
 * The app has no field for the document-level items, so they are folded into lines (spec section 3):
 *  - document discount: one negative "Discount" line (no item), taxed at the document-level rate when there is one
 *  - document-level GST: its rate is copied onto every line
 *  - extra charges (Shipping, Packaging...): no-item lines, 0% unless the charge carried tax
 *  - a return with no lines: one line for the whole amount
 * then `roundOff = stored total - computed payable`, so every document total equals Vyapar's to the paisa.
 */

const D0 = new Decimal(0)
const D = (v: Decimal.Value) => new Decimal(v)

export interface MappedLine {
  /** Vyapar item id (null for free-text lines). */
  itemId: number | null
  description: string
  hsnCode: string | null
  qty: string
  unit: string
  rate: string
  discountPct: string
  gstRatePct: string
}

export interface MappedDoc {
  lines: MappedLine[]
  interState: boolean
  /** True when the document carries any tax: a GST invoice rather than a non-GST bill. */
  isGst: boolean
  /** GST state code of the place of supply (the business's own state when blank). */
  placeOfSupplyState: string
  totals: InvoiceTotals
  /** Vyapar's stored total. */
  total: Decimal
  /** stored total - computed payable. */
  roundOff: Decimal
  /** Counts-only codes for anything that is not exactly representable. */
  issues: string[]
}

export interface MapContext {
  /** The business's GST state code. */
  businessState: string
  /** Importable goods by Vyapar item id. */
  items: ReadonlyMap<number, { name: string; hsn: string; unit: string }>
  /** Text for a document with no lines at all. */
  noItemsText: string
}

/** Percent of qty*price that a line discount amount is. Exact enough that the app's rounding gives the amount back. */
function discountPercent(l: HistoryLine, gross: Decimal): Decimal {
  const pct = D(l.discountPercent)
  if (pct.greaterThan(0)) return pct
  const amt = D(l.discountAmount)
  return amt.greaterThan(0) && gross.greaterThan(0) ? amt.div(gross).times(100) : D0
}

/**
 * Vyapar's stored line total (taxable value + tax) is what the bill actually charged. A few lines carry a
 * price and discount that disagree with it (the discount was applied but not kept on the line), so when they
 * do, the discount is taken from the stored total instead. Returns null when the line's own fields agree.
 */
function impliedDiscountPercent(l: HistoryLine, gross: Decimal): Decimal | null {
  if (!gross.greaterThan(0)) return null
  const storedNet = D(l.total).minus(D(l.taxAmount))
  const fieldNet = gross.minus(gross.times(discountPercent(l, gross)).div(100))
  if (storedNet.isNegative() || storedNet.minus(fieldNet).abs().lessThanOrEqualTo('0.01')) return null
  return gross.minus(storedNet).div(gross).times(100)
}

export function mapDocument(doc: HistoryDoc, ctx: MapContext): MappedDoc {
  const issues: string[] = []
  const docTaxAmount = D(doc.taxAmount)
  const hasDocTax = docTaxAmount.greaterThan(0)
  const discount = D(doc.discountAmount)

  // Item lines first: what the document's own rate is can depend on their total
  const item = doc.lines.map((l) => {
    const info = l.itemId === null ? undefined : ctx.items.get(l.itemId)
    const qty = D(l.qty), price = D(l.price)
    const gross = qty.times(price)
    return { l, info, qty, price, gross, taxed: D(l.taxAmount).greaterThan(0) }
  })
  const lineTaxed = item.some((x) => x.taxed)

  let docRate = D(doc.taxRate)
  if (hasDocTax && docRate.isZero()) docRate = D(doc.taxPercent)
  if (hasDocTax && docRate.isZero()) {
    const base = item.reduce((t, x) => t.plus(x.gross).minus(D(x.l.discountAmount)), D0).minus(discount)
    if (base.greaterThan(0)) docRate = docTaxAmount.div(base).times(100).toDecimalPlaces(2)
    issues.push('docTaxRateDerived')
  }
  if (hasDocTax && lineTaxed) issues.push('docTaxAndLineTax')

  const lines: MappedLine[] = item.map((x) => {
    const rate = x.taxed ? D(x.l.taxRate) : hasDocTax ? docRate : D0
    const implied = impliedDiscountPercent(x.l, x.gross)
    if (implied && !issues.includes('lineTotalUsed')) issues.push('lineTotalUsed')
    return {
      itemId: x.info ? x.l.itemId : null,
      description: x.info?.name ?? (x.l.description || 'Item'),
      hsnCode: x.info?.hsn || null,
      qty: x.qty.toString(),
      unit: x.l.unit || x.info?.unit || 'PCS',
      rate: x.price.toString(),
      discountPct: (implied ?? discountPercent(x.l, x.gross)).toString(),
      gstRatePct: rate.toString(),
    }
  })
  if (item.some((x) => x.l.itemId !== null && !x.info)) issues.push('lineItemNotImported')

  const usedIgst: boolean[] = [
    ...item.filter((x) => x.taxed).map((x) => x.l.igst),
    ...(hasDocTax ? [doc.taxIgst] : []),
  ]

  const extras = doc.extras.filter((e) => D(e.amount).greaterThan(0))

  if (discount.greaterThan(0)) {
    lines.push({ itemId: null, description: 'Discount', hsnCode: null, qty: '1', unit: 'PCS', rate: discount.negated().toString(), discountPct: '0', gstRatePct: hasDocTax ? docRate.toString() : '0' })
  }
  extras.forEach((e, i) => {
    let rate = D(e.taxRate)
    const tax = D(e.taxAmount)
    if (tax.greaterThan(0)) {
      if (rate.isZero()) rate = tax.div(D(e.amount)).times(100).toDecimalPlaces(2)
      usedIgst.push(e.igst)
      issues.push('extraChargeTaxed')
    } else rate = D0
    lines.push({ itemId: null, description: e.name || `Extra charge ${i + 1}`, hsnCode: null, qty: '1', unit: 'PCS', rate: D(e.amount).toString(), discountPct: '0', gstRatePct: rate.toString() })
  })

  const total = D(doc.total).toDecimalPlaces(2)
  if (item.length === 0) {
    // Amount-only document: everything that is not an extra or document-level item is the one line
    const base = total.minus(D(doc.roundOff)).minus(extras.reduce((t, e) => t.plus(e.amount), D0)).minus(docTaxAmount).plus(discount)
    lines.unshift({ itemId: null, description: ctx.noItemsText, hsnCode: null, qty: '1', unit: 'PCS', rate: base.toDecimalPlaces(2).toString(), discountPct: '0', gstRatePct: hasDocTax ? docRate.toString() : '0' })
    issues.push('amountOnly')
  }

  const placeCode = (doc.placeOfSupply ? stateOf(doc.placeOfSupply) : '') || ctx.businessState
  if (doc.placeOfSupply && !stateOf(doc.placeOfSupply)) issues.push('placeOfSupplyUnknown')
  const byPlace = isInterState(ctx.businessState, placeCode)
  // The tax code actually used decides intra or inter-state; with no tax the place of supply does
  const interState = usedIgst.length > 0 ? usedIgst.some(Boolean) : byPlace
  if (usedIgst.length > 0 && usedIgst.some(Boolean) !== usedIgst.every(Boolean)) issues.push('mixedGstIgst')
  if (usedIgst.length > 0 && interState !== byPlace) issues.push('taxCodeDiffersFromPlace')

  const totals = computeInvoice(
    lines.map((l) => ({ qty: l.qty, rate: l.rate, discountPct: l.discountPct, gstRatePct: l.gstRatePct })),
    interState,
  )
  const isGst = totals.taxAmt.greaterThan(0)
  const payable = money(totals.subTotal.plus(totals.taxAmt))
  const roundOff = money(total.minus(payable))
  if (roundOff.abs().greaterThan(5)) issues.push('roundOffOver5')
  else if (roundOff.abs().greaterThan(1)) issues.push('roundOffOver1')

  return { lines, interState, isGst, placeOfSupplyState: placeCode, totals, total, roundOff, issues }
}

/** The number a document keeps in the app: Vyapar's prefix + sequence verbatim, else a synthetic one. */
export const documentNumber = (doc: Pick<HistoryDoc, 'number' | 'txnId'>) => doc.number || `VYP-${doc.txnId}`

/** Sequence of a legacy number, for continuing the app's counters (NaN-safe: null when the sequence is not a plain integer). */
export function legacySequence(doc: Pick<HistoryDoc, 'sequence'>): number | null {
  return /^\d{1,9}$/.test(doc.sequence) ? Number(doc.sequence) : null
}

export const estimateStatus = (status: number) => (status === 4 ? 'ACCEPTED' as const : status === 2 ? 'SENT' as const : 'DRAFT' as const)
export const orderStatusOf = (status: number) => (status === 4 ? 'CLOSED' as const : 'OPEN' as const)

/** What the app's next estimate number must be to continue "EST-101" + sequence without clashing, or null when it cannot be derived. */
export function nextEstimateCounter(estimatePrefix: string, docs: Pick<HistoryDoc, 'prefix' | 'sequence'>[]): number | null {
  let best: number | null = null
  for (const d of docs) {
    const seq = legacySequence(d)
    if (seq === null || !d.prefix.startsWith(estimatePrefix)) continue
    const rest = d.prefix.slice(estimatePrefix.length)
    if (!/^\d*$/.test(rest)) continue
    const v = Number(`${rest}${seq + 1}`)
    if (Number.isSafeInteger(v) && (best === null || v > best)) best = v
  }
  return best
}
