/**
 * Generates IRP-compatible e-invoice JSON (Schema version 1.1).
 * Reference: https://einvoice1.gst.gov.in/Documents/einvoice_schema.pdf
 *
 * Only applicable to GST B2B invoices (buyer has GSTIN).
 * Walk-in / unregistered buyers use GSTR-1 B2CS reporting instead.
 */

import Decimal from 'decimal.js'
type Value = string | number | Decimal

interface Business {
  name: string
  gstin: string | null
  stateCode: string
  address: string | null
  phone: string | null
  email: string | null
}

interface Party {
  name: string
  gstin: string | null
  stateCode: string | null
  billingAddress: string | null
  phone: string | null
  email: string | null
}

interface InvoiceLine {
  description: string
  hsnCode: string | null
  qty: Value
  unit: string
  rate: Value
  discountPct: Value
  taxableValue: Value
  gstRatePct: Value
  cgstAmt: Value
  sgstAmt: Value
  igstAmt: Value
  lineTotal: Value
}

interface Invoice {
  number: string
  date: Date
  isInterState: boolean
  placeOfSupplyState: string
  subTotal: Value
  discountAmt: Value
  cgstAmt: Value
  sgstAmt: Value
  igstAmt: Value
  roundOff: Value
  total: Value
  lines: InvoiceLine[]
}

function d(val: Value): number {
  return Number(new Decimal(String(val)).toFixed(2))
}

function qty(val: Value): number {
  return Number(new Decimal(String(val)).toFixed(3))
}

/** Format date as DD/MM/YYYY for IRP */
function erpDate(date: Date): string {
  const dd = String(date.getUTCDate()).padStart(2, '0')
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0')
  const yyyy = date.getUTCFullYear()
  return `${dd}/${mm}/${yyyy}`
}

/**
 * Map GST unit codes to IRP unit codes.
 * IRP accepts a fixed set; default to "OTH" for unmapped units.
 */
const UNIT_MAP: Record<string, string> = {
  PCS: 'NOS',
  NOS: 'NOS',
  KG: 'KGS',
  KGS: 'KGS',
  GM: 'GMS',
  GMS: 'GMS',
  LTR: 'LTR',
  L: 'LTR',
  MTR: 'MTR',
  M: 'MTR',
  SQM: 'SQM',
  SQF: 'SQF',
  BOX: 'BOX',
  PKT: 'PAC',
  PAC: 'PAC',
  DOZ: 'DZN',
  DZN: 'DZN',
  SET: 'SET',
  TON: 'TON',
  MT: 'MT',
  BAG: 'BAG',
  BTL: 'BTL',
  CAN: 'CAN',
  TIN: 'CAN',
  ROL: 'ROL',
  RFT: 'RFT',
  SQY: 'SQY',
  CMS: 'CMS',
  CBM: 'CBM',
  CBF: 'CBF',
}

function mapUnit(unit: string): string {
  return UNIT_MAP[unit.toUpperCase()] ?? 'OTH'
}

export interface EInvoiceResult {
  json: object
  warnings: string[]
}

export function generateEInvoice(
  business: Business,
  party: Party,
  invoice: Invoice,
): EInvoiceResult {
  const warnings: string[] = []

  if (!business.gstin) warnings.push('Business GSTIN is missing — required for e-invoicing.')
  if (!party.gstin) warnings.push('Buyer GSTIN is missing — e-invoice is only for B2B (registered buyers).')

  // Determine supply type
  // B2B = both parties registered, INTER or INTRA state
  const supTyp = invoice.isInterState ? 'B2B' : 'B2B'

  // Seller details
  const [sellerAddr1, sellerAddr2] = splitAddress(business.address ?? business.name)
  const sellerStateCode = business.stateCode.padStart(2, '0')

  // Buyer details
  const [buyerAddr1, buyerAddr2] = splitAddress(party.billingAddress ?? party.name)
  const buyerStateCode = (party.stateCode ?? business.stateCode).padStart(2, '0')
  const posCode = invoice.placeOfSupplyState.padStart(2, '0')

  const itemList = invoice.lines.map((line, i) => {
    const isService = line.hsnCode ? line.hsnCode.startsWith('99') : false
    return {
      SlNo: String(i + 1),
      PrdDesc: line.description.slice(0, 300),
      IsServc: isService ? 'Y' : 'N',
      HsnCd: line.hsnCode ?? '',
      Qty: qty(line.qty),
      Unit: mapUnit(line.unit),
      UnitPrice: d(line.rate),
      TotAmt: d(new Decimal(String(line.qty)).times(String(line.rate))),
      Discount: d(
        new Decimal(String(line.qty)).times(String(line.rate)).times(String(line.discountPct)).div(100),
      ),
      AssAmt: d(line.taxableValue),
      GstRt: d(line.gstRatePct),
      IgstAmt: d(line.igstAmt),
      CgstAmt: d(line.cgstAmt),
      SgstAmt: d(line.sgstAmt),
      CesRt: 0,
      CesAmt: 0,
      TotItemVal: d(line.lineTotal),
    }
  })

  const einvoice = {
    Version: '1.1',
    TranDtls: {
      TaxSch: 'GST',
      SupTyp: supTyp,
      RegRev: 'N',
      IgstOnIntra: 'N',
    },
    DocDtls: {
      Typ: 'INV',
      No: invoice.number,
      Dt: erpDate(invoice.date),
    },
    SellerDtls: {
      Gstin: business.gstin ?? '',
      LglNm: business.name.slice(0, 100),
      TrdNm: business.name.slice(0, 100),
      Addr1: sellerAddr1.slice(0, 100),
      Addr2: sellerAddr2.slice(0, 100),
      Loc: sellerAddr1.slice(0, 50),
      Pin: 0,
      Stcd: sellerStateCode,
      Ph: business.phone ?? '',
      Em: business.email ?? '',
    },
    BuyerDtls: {
      Gstin: party.gstin ?? 'URP',
      LglNm: party.name.slice(0, 100),
      TrdNm: party.name.slice(0, 100),
      Pos: posCode,
      Addr1: buyerAddr1.slice(0, 100),
      Addr2: buyerAddr2.slice(0, 100),
      Loc: buyerAddr1.slice(0, 50),
      Pin: 0,
      Stcd: buyerStateCode,
      Ph: party.phone ?? '',
      Em: party.email ?? '',
    },
    ItemList: itemList,
    ValDtls: {
      AssVal: d(invoice.subTotal),
      CgstVal: d(invoice.cgstAmt),
      SgstVal: d(invoice.sgstAmt),
      IgstVal: d(invoice.igstAmt),
      CesVal: 0,
      StCesVal: 0,
      Discount: d(invoice.discountAmt),
      OthChrg: 0,
      RndOffAmt: d(invoice.roundOff),
      TotInvVal: d(invoice.total),
    },
  }

  return { json: einvoice, warnings }
}

function splitAddress(addr: string): [string, string] {
  if (!addr) return ['', '']
  const lines = addr.split(/[\n,]/).map((s) => s.trim()).filter(Boolean)
  const first = lines[0] ?? ''
  const rest = lines.slice(1).join(', ')
  return [first, rest]
}
