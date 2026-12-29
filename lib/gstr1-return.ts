import { baseQty } from './units'
import Decimal from 'decimal.js'
import * as XLSX from 'xlsx'
import { prisma } from './db'
import { stateName } from './states'
import { csvCell } from './csv'
import { hsnSummary } from './gst'

/**
 * Inter-state sales to unregistered buyers above this invoice value go in GSTR-1 table 5 (B2CL);
 * smaller ones are aggregated into B2CS. The limit was ₹2.5 lakh and was lowered to ₹1 lakh from
 * 1 Aug 2024. It is a constant so it is easy to change. Confirm the current value with your CA.
 */
export const B2CL_THRESHOLD = new Decimal(100000)

export interface SectionTable {
  headers: string[]
  rows: (string | number)[][]
}

export interface Gstr1Return {
  month: string
  b2b: SectionTable
  b2cl: SectionTable
  b2cs: SectionTable
  cdnr: SectionTable
  cdnur: SectionTable
  hsn: SectionTable
  docs: SectionTable
  /** Taxable value and tax per section, for the on-screen summary. */
  summary: { section: string; label: string; count: number; taxable: number; tax: number }[]
}

export const SECTION_KEYS = ['b2b', 'b2cl', 'b2cs', 'cdnr', 'cdnur', 'hsn', 'docs'] as const
export type SectionKey = (typeof SECTION_KEYS)[number]

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** dd-Mmm-yyyy, which the GST offline tool reads. */
function taxDate(d: Date): string {
  return `${String(d.getUTCDate()).padStart(2, '0')}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()}`
}

/** "33-Tamil Nadu", the place-of-supply format of the offline tool. */
function placeOfSupply(code: string): string {
  const name = stateName(code)
  return name === '-' ? code : `${code}-${name}`
}

const num = (d: Decimal.Value) => Number(new Decimal(d).toFixed(2))

/** Unit of quantity codes the return accepts; services (hours, days) map to OTH. */
const UQC: Record<string, string> = {
  PCS: 'PCS-PIECES', NOS: 'NOS-NUMBERS', KGS: 'KGS-KILOGRAMS', GMS: 'GMS-GRAMMES', LTR: 'LTR-LITRES',
  MLT: 'MLT-MILILITRE', MTR: 'MTR-METERS', CMS: 'CMS-CENTIMETERS', BOX: 'BOX-BOX', BAG: 'BAG-BAGS',
  BTL: 'BTL-BOTTLES', DOZ: 'DOZ-DOZENS', PAC: 'PAC-PACKS', SET: 'SET-SETS', TON: 'TON-TONNES',
  SQF: 'SQF-SQUARE FEET', SQM: 'SQM-SQUARE METERS', ROL: 'ROL-ROLLS',
}
const uqc = (unit: string) => UQC[unit] ?? 'OTH-OTHERS'

interface RateTotals { taxable: Decimal; cgst: Decimal; sgst: Decimal; igst: Decimal }
const zero = (): RateTotals => ({ taxable: new Decimal(0), cgst: new Decimal(0), sgst: new Decimal(0), igst: new Decimal(0) })

function byRate(lines: { gstRatePct: Decimal.Value; taxableValue: Decimal.Value; cgstAmt: Decimal.Value; sgstAmt: Decimal.Value; igstAmt: Decimal.Value }[]) {
  const m = new Map<number, RateTotals>()
  for (const l of lines) {
    const rate = Number(l.gstRatePct)
    const t = m.get(rate) ?? zero()
    t.taxable = t.taxable.plus(l.taxableValue)
    t.cgst = t.cgst.plus(l.cgstAmt)
    t.sgst = t.sgst.plus(l.sgstAmt)
    t.igst = t.igst.plus(l.igstAmt)
    m.set(rate, t)
  }
  return [...m.entries()].sort((a, b) => a[0] - b[0])
}

const isRegistered = (gstin: string | null | undefined) => (gstin ?? '').length === 15

export async function gstr1Return(businessId: string, month: string): Promise<Gstr1Return> {
  const [year, mon] = month.split('-').map(Number)
  const start = new Date(Date.UTC(year, mon - 1, 1))
  const end = new Date(Date.UTC(year, mon, 1))
  const range = { gte: start, lt: end }

  const business = await prisma.business.findUniqueOrThrow({ where: { id: businessId }, select: { stateCode: true } })

  const [invoices, creditNotes, issuedInvoices, issuedNotes] = await Promise.all([
    prisma.invoice.findMany({
      where: { businessId, isGst: true, status: { not: 'CANCELLED' }, date: range },
      include: { party: { select: { name: true, gstin: true, stateCode: true } }, lines: true },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    }),
    prisma.creditNote.findMany({
      where: { businessId, isGst: true, date: range },
      include: { party: { select: { name: true, gstin: true, stateCode: true } }, lines: true },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    }),
    // For table 13 every number issued counts, cancelled ones included
    prisma.invoice.findMany({
      where: { businessId, date: range },
      select: { number: true, status: true, isGst: true },
      orderBy: [{ createdAt: 'asc' }],
    }),
    prisma.creditNote.findMany({
      where: { businessId, date: range },
      select: { number: true },
      orderBy: [{ createdAt: 'asc' }],
    }),
  ])

  // ── Table 4: B2B, 5: B2CL, 7: B2CS (aggregated) ──
  const b2b: SectionTable = {
    headers: ['GSTIN/UIN of Recipient', 'Receiver Name', 'Invoice Number', 'Invoice date', 'Invoice Value', 'Place Of Supply', 'Reverse Charge', 'Applicable % of Tax Rate', 'Invoice Type', 'E-Commerce GSTIN', 'Rate', 'Taxable Value', 'Cess Amount'],
    rows: [],
  }
  const b2cl: SectionTable = {
    headers: ['Invoice Number', 'Invoice date', 'Invoice Value', 'Place Of Supply', 'Applicable % of Tax Rate', 'Rate', 'Taxable Value', 'Cess Amount', 'E-Commerce GSTIN'],
    rows: [],
  }
  const b2csAgg = new Map<string, { pos: string; rate: number; t: RateTotals }>()
  const addB2cs = (stateCode: string, rate: number, t: RateTotals, sign: 1 | -1) => {
    const key = `${stateCode}|${rate}`
    const cur = b2csAgg.get(key) ?? { pos: stateCode, rate, t: zero() }
    cur.t.taxable = cur.t.taxable.plus(t.taxable.times(sign))
    cur.t.cgst = cur.t.cgst.plus(t.cgst.times(sign))
    cur.t.sgst = cur.t.sgst.plus(t.sgst.times(sign))
    cur.t.igst = cur.t.igst.plus(t.igst.times(sign))
    b2csAgg.set(key, cur)
  }

  const tax = { b2b: new Decimal(0), b2cl: new Decimal(0) }
  const taxable = { b2b: new Decimal(0), b2cl: new Decimal(0) }
  let b2bCount = 0
  let b2clCount = 0

  for (const inv of invoices) {
    const rates = byRate(inv.lines)
    const total = new Decimal(inv.total)
    if (isRegistered(inv.party?.gstin)) {
      b2bCount++
      for (const [rate, t] of rates) {
        b2b.rows.push([inv.party!.gstin!, inv.party!.name, inv.number, taxDate(inv.date), num(total), placeOfSupply(inv.placeOfSupplyState), 'N', '', 'Regular', '', rate, num(t.taxable), 0])
        taxable.b2b = taxable.b2b.plus(t.taxable)
        tax.b2b = tax.b2b.plus(t.cgst).plus(t.sgst).plus(t.igst)
      }
    } else if (inv.isInterState && total.greaterThan(B2CL_THRESHOLD)) {
      b2clCount++
      for (const [rate, t] of rates) {
        b2cl.rows.push([inv.number, taxDate(inv.date), num(total), placeOfSupply(inv.placeOfSupplyState), '', rate, num(t.taxable), 0, ''])
        taxable.b2cl = taxable.b2cl.plus(t.taxable)
        tax.b2cl = tax.b2cl.plus(t.cgst).plus(t.sgst).plus(t.igst)
      }
    } else {
      for (const [rate, t] of rates) addB2cs(inv.placeOfSupplyState, rate, t, 1)
    }
  }

  // ── Table 9: credit notes (CDNR registered, CDNUR large inter-state unregistered) ──
  const cdnr: SectionTable = {
    headers: ['GSTIN/UIN of Recipient', 'Receiver Name', 'Note Number', 'Note Date', 'Note Type', 'Place Of Supply', 'Reverse Charge', 'Note Supply Type', 'Note Value', 'Applicable % of Tax Rate', 'Rate', 'Taxable Value', 'Cess Amount'],
    rows: [],
  }
  const cdnur: SectionTable = {
    headers: ['UR Type', 'Note Number', 'Note Date', 'Note Type', 'Place Of Supply', 'Note Value', 'Applicable % of Tax Rate', 'Rate', 'Taxable Value', 'Cess Amount'],
    rows: [],
  }
  const cdnTax = { cdnr: new Decimal(0), cdnur: new Decimal(0) }
  const cdnTaxable = { cdnr: new Decimal(0), cdnur: new Decimal(0) }
  let cdnrCount = 0
  let cdnurCount = 0

  for (const cn of creditNotes) {
    const rates = byRate(cn.lines)
    const total = new Decimal(cn.total)
    const posCode = cn.party?.stateCode ?? business.stateCode
    if (isRegistered(cn.party?.gstin)) {
      cdnrCount++
      for (const [rate, t] of rates) {
        cdnr.rows.push([cn.party!.gstin!, cn.party!.name, cn.number, taxDate(cn.date), 'C', placeOfSupply(posCode), 'N', 'Regular', num(total), '', rate, num(t.taxable), 0])
        cdnTaxable.cdnr = cdnTaxable.cdnr.plus(t.taxable)
        cdnTax.cdnr = cdnTax.cdnr.plus(t.cgst).plus(t.sgst).plus(t.igst)
      }
    } else if (cn.isInterState && total.greaterThan(B2CL_THRESHOLD)) {
      cdnurCount++
      for (const [rate, t] of rates) {
        cdnur.rows.push(['B2CL', cn.number, taxDate(cn.date), 'C', placeOfSupply(posCode), num(total), '', rate, num(t.taxable), 0])
        cdnTaxable.cdnur = cdnTaxable.cdnur.plus(t.taxable)
        cdnTax.cdnur = cdnTax.cdnur.plus(t.cgst).plus(t.sgst).plus(t.igst)
      }
    } else {
      // Small unregistered returns reduce the aggregated B2CS figures
      for (const [rate, t] of rates) addB2cs(posCode, rate, t, -1)
    }
  }

  const b2cs: SectionTable = {
    headers: ['Type', 'Place Of Supply', 'Applicable % of Tax Rate', 'Rate', 'Taxable Value', 'Cess Amount', 'E-Commerce GSTIN'],
    rows: [],
  }
  let b2csTaxable = new Decimal(0)
  let b2csTax = new Decimal(0)
  for (const { pos, rate, t } of [...b2csAgg.values()].sort((a, b) => a.pos.localeCompare(b.pos) || a.rate - b.rate)) {
    b2cs.rows.push(['OE', placeOfSupply(pos), '', rate, num(t.taxable), 0, ''])
    b2csTaxable = b2csTaxable.plus(t.taxable)
    b2csTax = b2csTax.plus(t.cgst).plus(t.sgst).plus(t.igst)
  }

  // ── Table 12: HSN summary (invoices, less credit notes) ──
  const hsnLines = [
    ...invoices.flatMap((i) => i.lines.map((l) => ({ ...l, sign: 1 }))),
    ...creditNotes.flatMap((c) => c.lines.map((l) => ({ ...l, sign: -1 }))),
  ]
  const signed = (l: (typeof hsnLines)[number]) => ({
    hsnCode: l.hsnCode,
    gstRatePct: l.gstRatePct,
    taxableValue: new Decimal(l.taxableValue).times(l.sign),
    cgstAmt: new Decimal(l.cgstAmt).times(l.sign),
    sgstAmt: new Decimal(l.sgstAmt).times(l.sign),
    igstAmt: new Decimal(l.igstAmt).times(l.sign),
  })
  // Quantity and unit per HSN+rate, tracked beside hsnSummary(). Boxes are counted in loose units.
  const boxed = hsnLines.flatMap((l) => (l.itemId && Number(l.unitFactor) !== 1 ? [l.itemId] : []))
  const looseUnit = new Map((await prisma.item.findMany({ where: { businessId, id: { in: boxed } }, select: { id: true, unit: true } })).map((i) => [i.id, i.unit]))
  const qtyByKey = new Map<string, { qty: Decimal; unit: string; desc: string; value: Decimal }>()
  for (const l of hsnLines) {
    const key = `${l.hsnCode?.trim() || '-'}|${new Decimal(l.gstRatePct).toString()}`
    const cur = qtyByKey.get(key) ?? { qty: new Decimal(0), unit: Number(l.unitFactor) === 1 ? l.unit : (looseUnit.get(l.itemId ?? '') ?? l.unit), desc: l.description, value: new Decimal(0) }
    cur.qty = cur.qty.plus(baseQty(l).times(l.sign))
    cur.value = cur.value.plus(new Decimal(l.lineTotal).times(l.sign))
    qtyByKey.set(key, cur)
  }
  const hsn: SectionTable = {
    headers: ['HSN', 'Description', 'UQC', 'Total Quantity', 'Total Value', 'Rate', 'Taxable Value', 'Integrated Tax Amount', 'Central Tax Amount', 'State/UT Tax Amount', 'Cess Amount'],
    rows: hsnSummary(hsnLines.map(signed)).map((r) => {
      const q = qtyByKey.get(`${r.hsnCode}|${r.gstRatePct.toString()}`)
      return [r.hsnCode === '-' ? '' : r.hsnCode, q?.desc ?? '', uqc(q?.unit ?? ''), num(q?.qty ?? 0), num(q?.value ?? 0), Number(r.gstRatePct), num(r.taxableValue), num(r.igstAmt), num(r.cgstAmt), num(r.sgstAmt), 0]
    }),
  }

  // ── Table 13: documents issued ──
  const docs: SectionTable = {
    headers: ['Nature of Document', 'Sr. No. From', 'Sr. No. To', 'Total Number', 'Cancelled'],
    rows: [],
  }
  const gstIssued = issuedInvoices.filter((i) => i.isGst)
  const nonGstIssued = issuedInvoices.filter((i) => !i.isGst)
  const docRow = (nature: string, list: { number: string; status?: string }[]) => {
    if (list.length === 0) return
    docs.rows.push([nature, list[0].number, list[list.length - 1].number, list.length, list.filter((d) => d.status === 'CANCELLED').length])
  }
  docRow('Invoices for outward supply', gstIssued)
  docRow('Bill of supply (non-GST bills)', nonGstIssued)
  docRow('Credit Note', issuedNotes.map((n) => ({ number: n.number })))

  const summary = [
    { section: 'b2b', label: 'B2B invoices (registered buyers)', count: b2bCount, taxable: num(taxable.b2b), tax: num(tax.b2b) },
    { section: 'b2cl', label: 'B2CL (large inter-state, unregistered)', count: b2clCount, taxable: num(taxable.b2cl), tax: num(tax.b2cl) },
    { section: 'b2cs', label: 'B2CS (other unregistered, by state and rate)', count: b2cs.rows.length, taxable: num(b2csTaxable), tax: num(b2csTax) },
    { section: 'cdnr', label: 'Credit notes to registered buyers', count: cdnrCount, taxable: num(cdnTaxable.cdnr), tax: num(cdnTax.cdnr) },
    { section: 'cdnur', label: 'Credit notes, large unregistered', count: cdnurCount, taxable: num(cdnTaxable.cdnur), tax: num(cdnTax.cdnur) },
    { section: 'hsn', label: 'HSN summary (net of credit notes)', count: hsn.rows.length, taxable: num(hsn.rows.reduce((s, r) => s + Number(r[6]), 0)), tax: num(hsn.rows.reduce((s, r) => s + Number(r[7]) + Number(r[8]) + Number(r[9]), 0)) },
    { section: 'docs', label: 'Documents issued', count: docs.rows.reduce((s, r) => s + Number(r[3]), 0), taxable: 0, tax: 0 },
  ]

  return { month, b2b, b2cl, b2cs, cdnr, cdnur, hsn, docs, summary }
}

/** One workbook, one sheet per section, in the column layout of the GST offline tool. */
export function gstr1Workbook(ret: Gstr1Return): Buffer {
  const wb = XLSX.utils.book_new()
  for (const key of SECTION_KEYS) {
    const t = ret[key]
    const ws = XLSX.utils.aoa_to_sheet([t.headers, ...t.rows])
    ws['!cols'] = t.headers.map((h) => ({ wch: Math.max(h.length + 2, 14) }))
    XLSX.utils.book_append_sheet(wb, ws, key)
  }
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer
}

/** One section as CSV (formula-injection safe), for uploading a single table. */
export function gstr1SectionCsv(table: SectionTable): string {
  return [table.headers, ...table.rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n'
}

