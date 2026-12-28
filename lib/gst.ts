import Decimal from 'decimal.js'

/**
 * All money/tax arithmetic for the app lives here. Pure functions, no DB access.
 * Amounts are rupees with 2dp; quantities carry 3dp.
 */

export type DecimalLike = Decimal.Value

const D = (v: DecimalLike) => new Decimal(v ?? 0)

/** Round half-up to 2dp — the convention Indian invoices use. */
export const money = (v: DecimalLike): Decimal => D(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)

/** Round half-up to 3dp, for quantities. */
export const quantity = (v: DecimalLike): Decimal => D(v).toDecimalPlaces(3, Decimal.ROUND_HALF_UP)

/**
 * Inter-state supply when the supplier's state differs from the place of supply.
 * A missing place of supply falls back to the supplier's state (intra-state).
 */
export function isInterState(
  businessStateCode: string,
  placeOfSupplyState: string | null | undefined,
): boolean {
  if (!placeOfSupplyState) return false
  return businessStateCode.trim() !== placeOfSupplyState.trim()
}

export interface LineInput {
  qty: DecimalLike
  rate: DecimalLike
  /** Per-line discount as a percentage of qty * rate. */
  discountPct?: DecimalLike
  gstRatePct?: DecimalLike
}

export interface LineAmounts {
  grossValue: Decimal
  discountAmt: Decimal
  taxableValue: Decimal
  cgstAmt: Decimal
  sgstAmt: Decimal
  igstAmt: Decimal
  taxAmt: Decimal
  lineTotal: Decimal
}

/**
 * Compute one line. Tax is charged on the post-discount taxable value.
 * Intra-state splits the tax evenly into CGST/SGST; the split is computed by
 * halving the *rate*, not the amount, so the two halves always re-sum to the
 * total tax without a stray paisa.
 */
export function computeLine(line: LineInput, interState: boolean): LineAmounts {
  const grossValue = money(D(line.qty).times(line.rate))
  const discountAmt = money(grossValue.times(D(line.discountPct ?? 0)).dividedBy(100))
  const taxableValue = money(grossValue.minus(discountAmt))

  const gstRate = D(line.gstRatePct ?? 0)

  let cgstAmt = money(0)
  let sgstAmt = money(0)
  let igstAmt = money(0)

  if (interState) {
    igstAmt = money(taxableValue.times(gstRate).dividedBy(100))
  } else {
    const half = money(taxableValue.times(gstRate).dividedBy(200))
    cgstAmt = half
    sgstAmt = half
  }

  const taxAmt = cgstAmt.plus(sgstAmt).plus(igstAmt)

  return {
    grossValue,
    discountAmt,
    taxableValue,
    cgstAmt,
    sgstAmt,
    igstAmt,
    taxAmt,
    lineTotal: money(taxableValue.plus(taxAmt)),
  }
}

export interface InvoiceTotals {
  lines: LineAmounts[]
  /** Sum of gross line values, before any discount. */
  grossTotal: Decimal
  /** Sum of taxable values (post line discounts) — the invoice "sub total". */
  subTotal: Decimal
  /** Sum of line-level discounts. */
  discountAmt: Decimal
  cgstAmt: Decimal
  sgstAmt: Decimal
  igstAmt: Decimal
  taxAmt: Decimal
  /** Signed adjustment that brings the payable to a whole rupee. */
  roundOff: Decimal
  total: Decimal
}

/**
 * Totals are the sum of already-rounded line values, so the invoice always
 * reconciles against the printed lines. The payable is then rounded to the
 * nearest rupee and the difference recorded as `roundOff`.
 */
export function computeInvoice(lines: LineInput[], interState: boolean): InvoiceTotals {
  const computed = lines.map((l) => computeLine(l, interState))

  const sum = (pick: (a: LineAmounts) => Decimal) =>
    computed.reduce((acc, l) => acc.plus(pick(l)), new Decimal(0))

  const grossTotal = money(sum((l) => l.grossValue))
  const subTotal = money(sum((l) => l.taxableValue))
  const discountAmt = money(sum((l) => l.discountAmt))
  const cgstAmt = money(sum((l) => l.cgstAmt))
  const sgstAmt = money(sum((l) => l.sgstAmt))
  const igstAmt = money(sum((l) => l.igstAmt))
  const taxAmt = cgstAmt.plus(sgstAmt).plus(igstAmt)

  const payable = money(subTotal.plus(taxAmt))
  const total = payable.toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
  const roundOff = money(total.minus(payable))

  return {
    lines: computed,
    grossTotal,
    subTotal,
    discountAmt,
    cgstAmt,
    sgstAmt,
    igstAmt,
    taxAmt,
    roundOff,
    total: money(total),
  }
}

/** HSN-wise tax summary, as required on the face of a GST tax invoice. */
export interface HsnSummaryRow {
  hsnCode: string
  gstRatePct: Decimal
  taxableValue: Decimal
  cgstAmt: Decimal
  sgstAmt: Decimal
  igstAmt: Decimal
}

export function hsnSummary(
  lines: Array<{
    hsnCode?: string | null
    gstRatePct?: DecimalLike
    taxableValue: DecimalLike
    cgstAmt: DecimalLike
    sgstAmt: DecimalLike
    igstAmt: DecimalLike
  }>,
): HsnSummaryRow[] {
  const byKey = new Map<string, HsnSummaryRow>()

  for (const line of lines) {
    const hsnCode = line.hsnCode?.trim() || '-'
    const gstRatePct = D(line.gstRatePct ?? 0)
    const key = `${hsnCode}|${gstRatePct.toString()}`

    const row =
      byKey.get(key) ??
      {
        hsnCode,
        gstRatePct,
        taxableValue: new Decimal(0),
        cgstAmt: new Decimal(0),
        sgstAmt: new Decimal(0),
        igstAmt: new Decimal(0),
      }

    row.taxableValue = row.taxableValue.plus(line.taxableValue)
    row.cgstAmt = row.cgstAmt.plus(line.cgstAmt)
    row.sgstAmt = row.sgstAmt.plus(line.sgstAmt)
    row.igstAmt = row.igstAmt.plus(line.igstAmt)
    byKey.set(key, row)
  }

  return [...byKey.values()]
}

// ---------- Amount in words (Indian numbering) ----------

const ONES = [
  '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
  'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen',
]

const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']

/** 0..99 */
function twoDigits(n: number): string {
  if (n < 20) return ONES[n]
  const t = TENS[Math.floor(n / 10)]
  const o = ONES[n % 10]
  return o ? `${t} ${o}` : t
}

/** 0..999 */
function threeDigits(n: number): string {
  const hundreds = Math.floor(n / 100)
  const rest = n % 100
  const parts: string[] = []
  if (hundreds) parts.push(`${ONES[hundreds]} Hundred`)
  if (rest) parts.push(twoDigits(rest))
  return parts.join(' ')
}

/** Integer part in Indian grouping: crore, lakh, thousand, hundred. */
function integerToWords(n: number): string {
  if (n === 0) return 'Zero'

  const crore = Math.floor(n / 10000000)
  const lakh = Math.floor((n % 10000000) / 100000)
  const thousand = Math.floor((n % 100000) / 1000)
  const rest = n % 1000

  const parts: string[] = []
  // Crores beyond 999 are themselves grouped in the Indian system, e.g. "One Lakh Crore".
  if (crore) parts.push(`${crore > 999 ? integerToWords(crore) : threeDigits(crore)} Crore`)
  if (lakh) parts.push(`${threeDigits(lakh)} Lakh`)
  if (thousand) parts.push(`${threeDigits(thousand)} Thousand`)
  if (rest) parts.push(threeDigits(rest))

  return parts.join(' ')
}

/**
 * "Rupees One Thousand Two Hundred and Fifty Paise Only" — the phrasing used on
 * Indian tax invoices. Negative amounts are prefixed with "Minus".
 */
export function amountInWords(value: DecimalLike): string {
  const amount = money(value)
  const negative = amount.isNegative()
  const abs = amount.abs()

  const rupees = abs.floor().toNumber()
  const paise = abs.minus(abs.floor()).times(100).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber()

  // Rounding paise up can carry into the rupees, e.g. 9.999 -> 10.00.
  const carriedRupees = paise === 100 ? rupees + 1 : rupees
  const carriedPaise = paise === 100 ? 0 : paise

  const parts: string[] = []
  if (negative) parts.push('Minus')
  parts.push('Rupees', integerToWords(carriedRupees))
  if (carriedPaise > 0) parts.push('and', twoDigits(carriedPaise), 'Paise')
  parts.push('Only')

  return parts.join(' ').replace(/\s+/g, ' ')
}

/** Format for display: 1,23,456.78 (Indian digit grouping). */
export function formatINR(value: DecimalLike): string {
  return money(value).toNumber().toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

/** An amount with its rupee sign, the minus in front: −₹1,234.00, never ₹-1,234.00. */
export function formatRupees(value: DecimalLike): string {
  const m = money(value)
  return `${m.lessThan(0) ? '−' : ''}₹${formatINR(m.abs())}`
}

/** Derive invoice status from the payable and what has been received. */
export function invoiceStatus(
  total: DecimalLike,
  amountPaid: DecimalLike,
): 'UNPAID' | 'PARTIAL' | 'PAID' {
  const t = money(total)
  const p = money(amountPaid)
  if (p.lessThanOrEqualTo(0)) return 'UNPAID'
  if (p.greaterThanOrEqualTo(t)) return 'PAID'
  return 'PARTIAL'
}
