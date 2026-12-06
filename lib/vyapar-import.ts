import * as XLSX from 'xlsx'
import Decimal from 'decimal.js'
import { partySchema } from './schemas/party'
import { itemSchema } from './schemas/item'
import { GST_STATES, UNITS } from './states'
import type { SkippedRow } from './item-import'

/**
 * Reading Vyapar's "All Party Report" and "Stock Detail Report" (or Stock Summary) exports.
 * Pure functions: no database, no Next. The server actions match the rows against the business.
 */

export const VYAPAR_MAX_BYTES = 5 * 1024 * 1024
export const VYAPAR_MAX_ROWS = 5000

const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')
const text = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim())
const D0 = new Decimal(0)

/** Which kind of spreadsheet these bytes are, judged by content rather than the file name. */
export function sniffSpreadsheet(buf: Buffer): 'xls' | 'xlsx' | 'csv' | null {
  if (buf.length >= 4 && buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0) return 'xls'
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) return 'xlsx'
  const head = buf.subarray(0, 4096)
  if (head.length > 0 && !head.includes(0)) return 'csv'
  return null
}

/** Check name, size and content of an uploaded report. Returns a user-facing message, or null when fine. */
export function vyaparFileError(name: string, size: number, buf: Buffer): string | null {
  if (size === 0) return 'The file is empty.'
  if (size > VYAPAR_MAX_BYTES) return 'That file is over 5 MB.'
  const ext = name.toLowerCase().match(/\.(xlsx|xls|csv)$/)?.[1]
  if (!ext) return 'Upload an .xls, .xlsx or .csv file.'
  const kind = sniffSpreadsheet(buf)
  if (!kind || (ext === 'csv') !== (kind === 'csv')) return 'That file is not a real spreadsheet of that type.'
  return null
}

/** A cell as money or quantity. `undefined` for blank, `null` for text that is not a number. Dr/Cr, brackets and a minus sign all work. */
export function parseAmount(v: unknown): { value: Decimal; side?: 'DR' | 'CR' } | null | undefined {
  if (typeof v === 'number') return Number.isFinite(v) ? { value: new Decimal(v) } : null
  let s = text(v)
  if (s === '') return undefined
  let side: 'DR' | 'CR' | undefined
  s = s.replace(/₹|rs\.?|inr/gi, '').replace(/,/g, '').trim()
  const tail = s.match(/(?:\s*)(dr|cr|to receive|to pay|you'?ll get|you'?ll give)\.?$/i)
  if (tail) {
    side = /^(dr|to receive|you'?ll get)/i.test(tail[1]) ? 'DR' : 'CR'
    s = s.slice(0, tail.index).trim()
  }
  const lead = s.match(/^(dr|cr)\.?\s+/i)
  if (lead) { side = lead[1].toLowerCase() === 'dr' ? 'DR' : 'CR'; s = s.slice(lead[0].length) }
  let neg = false
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1) }
  if (!/^[-+]?\d*\.?\d+$/.test(s.trim())) return null
  const n = new Decimal(s.trim())
  return { value: neg ? n.negated() : n, side }
}

/** A quantity, tolerating a trailing unit ("5.00 Pcs"). */
function parseQty(v: unknown): Decimal | null | undefined {
  if (typeof v === 'string') {
    const m = v.replace(/,/g, '').trim().match(/^(-?\d*\.?\d+)\s*[A-Za-z]*\.?$/)
    if (m) return new Decimal(m[1])
  }
  const r = parseAmount(v)
  return r === undefined || r === null ? r : r.value
}

function readRows(data: Buffer | ArrayBuffer): unknown[][] {
  try {
    const wb = XLSX.read(data, { type: 'buffer' })
    return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: '' }) as unknown[][]
  } catch {
    throw new Error('Could not read that file. Upload the Excel file exported from Vyapar.')
  }
}

function findHeader<F extends string>(rows: unknown[][], aliases: Record<string, F>, need: (cols: (F | undefined)[]) => boolean) {
  for (let i = 0; i < Math.min(rows.length, 20); i++) {
    const cols = rows[i].map((h) => aliases[norm(h)])
    if (need(cols)) return { idx: i, cols }
  }
  return null
}

const isTotalLabel = (s: string) => /^(grand\s+)?total$/i.test(s.trim())
export const stateOf = (v: string) => {
  const code = v.match(/^\d{1,2}/)?.[0]?.padStart(2, '0')
  if (code && GST_STATES.some((s) => s.code === code)) return code
  return GST_STATES.find((s) => norm(s.name) === norm(v))?.code ?? ''
}
export const nameKey = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim()
export const phoneKey = (s: string | null | undefined) => (s ?? '').replace(/\D/g, '').slice(-10)

// ---------- Parties ----------

type PartyField = 'name' | 'address' | 'gstin' | 'phone' | 'email' | 'state' | 'receivable' | 'payable' | 'balance' | 'creditLimit'
const PARTY_ALIASES: Record<string, PartyField> = {
  partyname: 'name', name: 'name', party: 'name', customername: 'name',
  address: 'address', billingaddress: 'address',
  gstin: 'gstin', gstno: 'gstin', gstnumber: 'gstin',
  phone: 'phone', phoneno: 'phone', mobile: 'phone', mobileno: 'phone', contact: 'phone', contactno: 'phone',
  email: 'email', emailid: 'email',
  state: 'state',
  receivablebalance: 'receivable', receivable: 'receivable', toreceive: 'receivable', youllget: 'receivable', amountreceivable: 'receivable',
  payablebalance: 'payable', payable: 'payable', topay: 'payable', youllgive: 'payable', amountpayable: 'payable',
  balance: 'balance', closingbalance: 'balance', openingbalance: 'balance', currentbalance: 'balance', amount: 'balance',
  creditlimit: 'creditLimit',
}

export interface VyaparParty {
  row: number
  name: string
  address: string
  gstin: string
  phone: string
  email: string
  stateCode: string
  /** Receivable means a customer owes the shop; payable means the shop owes a supplier. */
  type: 'CUSTOMER' | 'SUPPLIER' | 'BOTH'
  direction: 'RECEIVABLE' | 'PAYABLE' | 'NONE'
  /** Always positive: how much is owed in that direction. */
  amount: string
  creditLimit: string
  duplicate: boolean
  warnings: string[]
}

export interface VyaparPartyParse {
  parties: VyaparParty[]
  skipped: SkippedRow[]
  totals: { receivable: string; payable: string; count: number }
  /** Totals row printed in the file, when there is one. */
  declared: { receivable: string | null; payable: string | null } | null
  warnings: string[]
}

export function parseVyaparParties(data: Buffer | ArrayBuffer): VyaparPartyParse {
  const rows = readRows(data)
  const header = findHeader(rows, PARTY_ALIASES, (c) =>
    c.includes('name') && (c.includes('receivable') || c.includes('payable') || c.includes('balance')))
  if (!header) throw new Error('This does not look like the Vyapar "All Party Report": no Party Name and Receivable/Payable columns found.')
  const { idx, cols } = header
  const body = rows.slice(idx + 1)
  if (body.length > VYAPAR_MAX_ROWS) throw new Error(`Too many rows (${body.length}).`)

  const parties: VyaparParty[] = []
  const skipped: SkippedRow[] = []
  const warnings: string[] = []
  let declared: VyaparPartyParse['declared'] = null
  const seen = new Set<string>()
  let receivable = D0, payable = D0

  body.forEach((r, i) => {
    const row = idx + 2 + i
    const raw: Partial<Record<PartyField, unknown>> = {}
    cols.forEach((f, c) => { if (f && raw[f] === undefined) raw[f] = r[c] })
    if (r.every((v) => text(v) === '')) return
    const name = text(raw.name)

    const rec = parseAmount(raw.receivable), pay = parseAmount(raw.payable), bal = parseAmount(raw.balance)
    if (isTotalLabel(name) || (name === '' && text(r[0]) !== '' && isTotalLabel(text(r[0])))) {
      declared = {
        receivable: rec ? rec.value.abs().toFixed(2) : null,
        payable: pay ? pay.value.abs().toFixed(2) : null,
      }
      return
    }
    if (name === '') { skipped.push({ row, name: '', reason: 'No party name' }); return }
    if ([rec, pay, bal].includes(null)) { skipped.push({ row, name, reason: 'The balance is not a number' }); return }

    // Net balance: positive = receivable. Separate columns win; a single column uses Dr/Cr text or its sign.
    let net = D0
    const warn: string[] = []
    if (rec || pay) {
      const r1 = rec ? rec.value : D0
      const p1 = pay ? pay.value.abs() : D0
      if (!r1.isZero() && !p1.isZero()) warn.push('Has both a receivable and a payable amount; the difference is used')
      net = r1.minus(p1)
    } else if (bal) {
      net = bal.side === 'CR' ? bal.value.abs().negated() : bal.side === 'DR' ? bal.value.abs() : bal.value
    }

    const type = net.isNegative() ? 'SUPPLIER' : 'CUSTOMER'
    const direction = net.isZero() ? 'NONE' : net.isNegative() ? 'PAYABLE' : 'RECEIVABLE'
    let gstin = text(raw.gstin).toUpperCase()
    let phone = text(raw.phone).replace(/\.0+$/, '')
    let email = text(raw.email)
    const stateRaw = text(raw.state)
    const build = () => partySchema.safeParse({
      type, name, phone, email, gstin,
      stateCode: stateOf(stateRaw) || (gstin.length >= 2 ? gstin.slice(0, 2) : ''),
      billingAddress: text(raw.address), openingBalance: net.abs().toFixed(2),
    })
    let check = build()
    if (!check.success) {
      const bad = new Set(check.error.issues.map((x) => String(x.path[0])))
      if (bad.has('gstin') && gstin) { warn.push(`GSTIN ${gstin} is not valid and was left out`); gstin = '' }
      if (bad.has('phone') && phone) { warn.push('Phone number is not valid and was left out'); phone = '' }
      if (bad.has('email') && email) { warn.push('Email is not valid and was left out'); email = '' }
      check = build()
    }
    if (!check.success) {
      skipped.push({ row, name, reason: check.error.issues.map((x) => x.message).join('; ') })
      return
    }
    const key = nameKey(name)
    const duplicate = seen.has(key)
    seen.add(key)
    if (duplicate) warn.push('Same name appears more than once in the file')
    if (type === 'SUPPLIER' && !net.isZero() && !gstin) warn.push('Supplier has no GSTIN, so GST on its bills will not count as input credit')

    if (net.isPositive() && !net.isZero()) receivable = receivable.plus(net)
    if (net.isNegative()) payable = payable.plus(net.abs())
    parties.push({
      row, name, address: text(raw.address), gstin, phone, email,
      stateCode: check.data.stateCode ?? '', type, direction, amount: net.abs().toFixed(2),
      creditLimit: text(raw.creditLimit).replace(/,/g, ''), duplicate, warnings: warn,
    })
  })

  const totals = { receivable: receivable.toFixed(2), payable: payable.toFixed(2), count: parties.length }
  const d = declared as VyaparPartyParse['declared']
  if (d) {
    if (d.receivable !== null && d.receivable !== totals.receivable) warnings.push(`The file's total receivable (${d.receivable}) differs from the rows read (${totals.receivable}).`)
    if (d.payable !== null && d.payable !== totals.payable) warnings.push(`The file's total payable (${d.payable}) differs from the rows read (${totals.payable}).`)
  }
  return { parties, skipped, totals, declared: d, warnings }
}

// ---------- Items ----------

type ItemField = 'name' | 'opening' | 'qtyIn' | 'qtyOut' | 'closing' | 'unit' | 'category' | 'salePrice' | 'purchasePrice' | 'value' | 'hsn' | 'code'
const ITEM_ALIASES: Record<string, ItemField> = {
  itemname: 'name', name: 'name', item: 'name',
  openingquantity: 'opening', openingqty: 'opening',
  quantityin: 'qtyIn', qtyin: 'qtyIn',
  quantityout: 'qtyOut', qtyout: 'qtyOut',
  closingquantity: 'closing', closingqty: 'closing', itemstockquantity: 'closing', stockquantity: 'closing',
  currentstock: 'closing', quantity: 'closing', stockqty: 'closing', currentquantity: 'closing',
  unit: 'unit', uom: 'unit', basicunit: 'unit',
  category: 'category', itemcategory: 'category', group: 'category',
  saleprice: 'salePrice', sellingprice: 'salePrice',
  purchaseprice: 'purchasePrice', costprice: 'purchasePrice',
  stockvalue: 'value', itemstockvalue: 'value', closingvalue: 'value', closingstockvalue: 'value',
  hsn: 'hsn', hsnsac: 'hsn', hsncode: 'hsn',
  itemcode: 'code', code: 'code',
}

export interface VyaparItem {
  row: number
  name: string
  /** Stock in the file (may be negative). */
  fileQty: string
  /** Stock that will be loaded (never negative). */
  qty: string
  /** Cost per unit, or '' when the file has none. */
  cost: string
  salePrice: string
  unit: string
  category: string
  hsn: string
  /** Only a backup file carries these. */
  wholesalePrice?: string
  gstRatePct?: string
  lowStockAt?: string
  duplicate: boolean
  warnings: string[]
}

export interface VyaparStockParse {
  items: VyaparItem[]
  skipped: SkippedRow[]
  totals: { count: number; qty: string; /** Negative balances left out. */ negativeCount: number; zeroCount: number; value: string | null }
  declared: { qty: string | null } | null
  warnings: string[]
}

export function parseVyaparStock(data: Buffer | ArrayBuffer): VyaparStockParse {
  const rows = readRows(data)
  const header = findHeader(rows, ITEM_ALIASES, (c) =>
    c.includes('name') && (c.includes('closing') || c.includes('opening')))
  if (!header) throw new Error('This does not look like the Vyapar "Stock Detail Report": no Item Name and quantity columns found.')
  const { idx, cols } = header
  const body = rows.slice(idx + 1)
  if (body.length > VYAPAR_MAX_ROWS) throw new Error(`Too many rows (${body.length}).`)

  const items: VyaparItem[] = []
  const skipped: SkippedRow[] = []
  const warnings: string[] = []
  const seen = new Set<string>()
  let declared: VyaparStockParse['declared'] = null
  let qtyTotal = D0, valueTotal = D0, valueKnown = true, negativeCount = 0, zeroCount = 0

  body.forEach((r, i) => {
    const row = idx + 2 + i
    const raw: Partial<Record<ItemField, unknown>> = {}
    cols.forEach((f, c) => { if (f && raw[f] === undefined) raw[f] = r[c] })
    if (r.every((v) => text(v) === '')) return
    const name = text(raw.name)
    if (isTotalLabel(name)) {
      const q = parseQty(raw.closing)
      declared = { qty: q ? q.toFixed(3).replace(/\.?0+$/, '') : null }
      return
    }
    if (name === '') { skipped.push({ row, name: '', reason: 'No item name' }); return }

    let qty = parseQty(raw.closing)
    if (qty === undefined) {
      const o = parseQty(raw.opening), a = parseQty(raw.qtyIn), b = parseQty(raw.qtyOut)
      if (o !== undefined || a !== undefined || b !== undefined) qty = (o ?? D0).plus(a ?? D0).minus(b ?? D0)
    }
    if (qty === null || qty === undefined) { skipped.push({ row, name, reason: 'The stock quantity is not a number' }); return }
    qty = qty.toDecimalPlaces(3)

    const warn: string[] = []
    const sale = parseAmount(raw.salePrice), buy = parseAmount(raw.purchasePrice), val = parseAmount(raw.value)
    let cost: Decimal | null = null
    if (val && qty.greaterThan(0) && !val.value.isNegative()) cost = val.value.div(qty).toDecimalPlaces(4)
    else if (buy && !buy.value.isNegative()) cost = buy.value
    if (qty.greaterThan(0) && cost === null) warn.push('No cost in the file: stock will be valued at 0 unless the item already has a cost')
    if (qty.isNegative()) { warn.push(`Negative stock in Vyapar (${qty.toString()}): loaded as 0`); negativeCount++ }
    else if (qty.isZero()) zeroCount++
    const loaded = qty.isNegative() ? D0 : qty

    const unitRaw = text(raw.unit).toUpperCase()
    const unit = (UNITS as readonly string[]).includes(unitRaw) ? unitRaw : 'PCS'
    if (unitRaw && unit !== unitRaw) warn.push(`Unit "${unitRaw}" is not one of the app's units: PCS used`)
    const hsn = text(raw.hsn).replace(/\.0+$/, '')
    const check = itemSchema.safeParse({
      name, unit, salePrice: sale && !sale.value.isNegative() ? sale.value.toFixed(2) : '0',
      category: text(raw.category), hsnCode: hsn, purchasePrice: cost ? cost.toString() : '',
      openingStock: loaded.toString(), lowStockAt: '',
    })
    if (!check.success) { skipped.push({ row, name, reason: check.error.issues.map((x) => `${String(x.path[0])}: ${x.message}`).join('; ') }); return }
    if (!sale) warn.push('No sale price in the file: set to 0, fix it on the item later')

    const key = nameKey(name)
    const duplicate = seen.has(key)
    seen.add(key)
    if (duplicate) warn.push('Same name appears more than once in the file')

    qtyTotal = qtyTotal.plus(qty)
    if (cost !== null) valueTotal = valueTotal.plus(loaded.times(cost))
    else if (loaded.greaterThan(0)) valueKnown = false
    items.push({
      row, name, fileQty: qty.toString(), qty: loaded.toString(), cost: cost ? cost.toString() : '',
      salePrice: check.data.salePrice.toString(), unit, category: text(raw.category), hsn, duplicate, warnings: warn,
    })
  })

  const totals = {
    count: items.length, qty: qtyTotal.toString(), negativeCount, zeroCount,
    value: valueKnown && items.length > 0 ? valueTotal.toFixed(2) : null,
  }
  const d = declared as VyaparStockParse['declared']
  if (d?.qty != null && new Decimal(d.qty).minus(qtyTotal).abs().greaterThan(0.001)) {
    warnings.push(`The file's total closing quantity (${d.qty}) differs from the rows read (${qtyTotal.toString()}).`)
  }
  return { items, skipped, totals, declared: d, warnings }
}

// ---------- Matching and recording ----------

export interface ExistingParty { id: string; name: string; type: string; gstin: string | null; phone: string | null; openingBalance: string }

/** An existing party for a file row: same GSTIN, else same phone, else same name. */
export function matchParty(existing: ExistingParty[], p: Pick<VyaparParty, 'gstin' | 'phone' | 'name'>): ExistingParty | null {
  if (p.gstin) { const m = existing.find((e) => e.gstin?.toUpperCase() === p.gstin); if (m) return m }
  const ph = phoneKey(p.phone)
  if (ph.length >= 8) { const m = existing.find((e) => phoneKey(e.phone) === ph); if (m) return m }
  const n = nameKey(p.name)
  return existing.find((e) => nameKey(e.name) === n) ?? null
}

/** A customer can't carry a payable opening and a supplier can't carry a receivable one (the ledger posts by type). */
export function typeConflict(existingType: string, direction: VyaparParty['direction']): boolean {
  if (direction === 'NONE') return false
  return existingType === 'SUPPLIER' ? direction === 'RECEIVABLE' : direction === 'PAYABLE'
}

export interface CutoverFigures {
  date: string
  receivable: string | null
  payable: string | null
  stockValue: string | null
  cashBank: string | null
}

/** One line for the audit log that the cut-over check can read back later. */
export function formatCutoverSummary(f: CutoverFigures, counts: string): string {
  const v = (x: string | null) => x ?? 'na'
  return `Vyapar import as of ${f.date}: ${counts} [recv=${v(f.receivable)} pay=${v(f.payable)} stock=${v(f.stockValue)} cash=${v(f.cashBank)}]`
}

export function parseCutoverSummary(s: string): CutoverFigures | null {
  const m = s.match(/^Vyapar import as of (\d{4}-\d{2}-\d{2}):.*\[recv=(\S+) pay=(\S+) stock=(\S+) cash=(\S+)\]$/)
  if (!m) return null
  const v = (x: string) => (x === 'na' ? null : x)
  return { date: m[1], receivable: v(m[2]), payable: v(m[3]), stockValue: v(m[4]), cashBank: v(m[5]) }
}
