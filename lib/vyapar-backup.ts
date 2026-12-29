import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Unzip, UnzipInflate } from 'fflate'
import Decimal from 'decimal.js'
import initSqlJs, { type Database, type SqlValue } from 'sql.js'
import { partySchema } from './schemas/party'
import { itemSchema } from './schemas/item'
import { GST_STATES } from './states'
import { nameKey, stateOf, type VyaparItem, type VyaparParty } from './vyapar-import'
import type { SkippedRow } from './item-import'

/**
 * Reading a Vyapar backup (.vyb is a zip holding one SQLite .vyp file). Pure JS: fflate unzips and
 * sql.js (SQLite as wasm) opens the database from memory. Only fixed SELECTs run, nothing is ever
 * written to disk, and the file is checked for size, shape and version before any row is trusted.
 */

export const VYB_MAX_UPLOAD = 10 * 1024 * 1024
export const VYB_MAX_UNCOMPRESSED = 60 * 1024 * 1024
/** PRAGMA user_version values this reader has been checked against. Anything else is refused, never guessed. */
export const SUPPORTED_USER_VERSIONS = [110]

export class VyaparBackupError extends Error {}

const SQLITE_MAGIC = 'SQLite format 3\0'
const D0 = new Decimal(0)
export const text = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim())
export const dec = (v: unknown) => { try { return v === null || v === undefined || v === '' ? D0 : new Decimal(String(v)) } catch { return D0 } }
export const day = (v: unknown) => text(v).slice(0, 10)

// ---------- Unzip ----------

const startsWith = (b: Uint8Array, s: string) => b.length >= s.length && [...s].every((c, i) => b[i] === c.charCodeAt(0))

/** The one database inside a .vyb, or the bytes themselves when a bare .vyp was uploaded. */
export function extractDatabase(bytes: Uint8Array): Uint8Array {
  if (bytes.length === 0) throw new VyaparBackupError('The file is empty.')
  if (bytes.length > VYB_MAX_UPLOAD) throw new VyaparBackupError('That file is over 10 MB.')
  if (startsWith(bytes, SQLITE_MAGIC)) {
    if (bytes.length > VYB_MAX_UNCOMPRESSED) throw new VyaparBackupError('That backup is too large to read.')
    return bytes
  }
  if (!(bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04)) {
    throw new VyaparBackupError('That is not a Vyapar backup. Upload the .vyb file from Vyapar (Settings → Backup/Restore).')
  }

  const chunks: Uint8Array[] = []
  let total = 0
  let entries = 0
  let failure: string | null = null
  const fail = (m: string) => { failure = failure ?? m }
  const unzip = new Unzip((file) => {
    if (file.name.endsWith('/')) return
    entries++
    if (entries > 1) { fail('That backup has more than one file inside, so it is not a plain Vyapar backup.'); return }
    if (!/\.(vyp|db|sqlite)$/i.test(file.name)) { fail('That zip does not hold a Vyapar database (.vyp).'); return }
    if (file.originalSize !== undefined && file.originalSize > VYB_MAX_UNCOMPRESSED) { fail('That backup is too large to read.'); return }
    file.ondata = (err, chunk) => {
      if (err) { fail('That backup file is damaged or password-protected.'); return }
      if (failure) return
      total += chunk.length
      if (total > VYB_MAX_UNCOMPRESSED) { fail('That backup is too large to read.'); file.terminate(); return }
      chunks.push(chunk)
    }
    file.start()
  })
  unzip.register(UnzipInflate)
  try {
    unzip.push(bytes, true)
  } catch {
    throw new VyaparBackupError('That backup file is damaged or incomplete. Create a new backup in Vyapar and try again.')
  }
  if (failure) throw new VyaparBackupError(failure)
  if (entries !== 1) throw new VyaparBackupError('That zip does not hold a Vyapar database (.vyp).')
  const out = new Uint8Array(total)
  let at = 0
  for (const c of chunks) { out.set(c, at); at += c.length }
  if (!startsWith(out, SQLITE_MAGIC)) {
    throw new VyaparBackupError('The file inside is not a Vyapar database (or it is password-protected).')
  }
  return out
}

// ---------- SQLite ----------

type SqlJs = Awaited<ReturnType<typeof initSqlJs>>
let sqlJs: Promise<SqlJs> | null = null
export function loadSql(): Promise<SqlJs> {
  // The wasm is read from node_modules by path: bundlers can't locate it for sql.js. next.config.ts ships it in the image.
  sqlJs ??= initSqlJs({ wasmBinary: readFileSync(join(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm')) as unknown as ArrayBuffer })
  return sqlJs
}

export type Row = Record<string, SqlValue>
/** Every query in this file is a constant SELECT or PRAGMA read. */
export function all(db: Database, sql: string): Row[] {
  const res = db.exec(sql)[0]
  if (!res) return []
  return res.values.map((v) => Object.fromEntries(res.columns.map((c, i) => [c, v[i]])))
}

/** Tables and columns this reader depends on. A backup missing any of them is from a version it has not been checked against. */
const REQUIRED: Record<string, string[]> = {
  kb_names: ['name_id', 'full_name', 'phone_number', 'email', 'amount', 'address', 'name_type', 'name_gstin_number', 'name_state', 'credit_limit', 'credit_limit_enabled', 'name_is_active', 'pincode'],
  kb_items: ['item_id', 'item_name', 'item_sale_unit_price', 'item_purchase_unit_price', 'item_stock_quantity', 'item_stock_value', 'item_min_stock_quantity', 'item_hsn_sac_code', 'item_tax_id', 'item_tax_type', 'item_tax_type_purchase', 'item_wholesale_price', 'item_tax_type_wholesale_price', 'base_unit_id', 'category_id', 'item_is_active', 'item_type'],
  kb_tax_code: ['tax_code_id', 'tax_code_name', 'tax_rate'],
  kb_item_units: ['unit_id', 'unit_short_name'],
  kb_item_categories: ['item_category_id', 'item_category_name'],
  kb_item_categories_mapping: ['id', 'item_id', 'category_id'],
  kb_transactions: ['txn_id', 'txn_name_id', 'txn_type', 'txn_date', 'txn_date_modified'],
  kb_firms: ['firm_name'],
  kb_paymentTypes: ['paymentType_name', 'paymentType_type', 'paymentType_opening_balance'],
  loan_accounts: ['loan_account_name', 'opening_bal'],
}

const unsupported = (v: string) => new VyaparBackupError(`This backup is from an unsupported Vyapar version (${v}). Use the report import instead (All Party Report and Stock Detail Report).`)

export function checkShape(db: Database, extra: Record<string, string[]> = {}): number {
  const uv = Number(db.exec('PRAGMA user_version')[0]?.values[0]?.[0])
  if (!Number.isInteger(uv)) throw new VyaparBackupError('That file does not look like a Vyapar database.')
  const tables = new Set(all(db, "SELECT name FROM sqlite_master WHERE type = 'table'").map((r) => String(r.name)))
  if (!tables.has('kb_names') || !tables.has('kb_items')) throw new VyaparBackupError('That file does not look like a Vyapar database.')
  if (!SUPPORTED_USER_VERSIONS.includes(uv)) throw unsupported(`user_version ${uv}`)
  for (const [t, cols] of Object.entries({ ...REQUIRED, ...extra })) {
    if (!tables.has(t)) throw unsupported(`user_version ${uv}, table ${t} missing`)
    const have = new Set(all(db, `PRAGMA table_info(${t})`).map((r) => String(r.name)))
    const miss = cols.find((c) => !have.has(c))
    if (miss) throw unsupported(`user_version ${uv}, ${t}.${miss} missing`)
  }
  return uv
}

// ---------- Mapping ----------

/** Vyapar unit short names to this app's units. Anything else becomes PCS with a warning on the item. */
export const UNIT_MAP: Record<string, string> = {
  bag: 'BAG', box: 'BOX', btl: 'BTL', dzn: 'DOZ', gm: 'GMS', kg: 'KGS', ltr: 'LTR', ml: 'MLT', mtr: 'MTR', nos: 'NOS',
  pac: 'PAC', pcs: 'PCS', rol: 'ROL', sqf: 'SQF', sqm: 'SQM', hur: 'HRS', day: 'DAY', unit: 'PCS', set: 'SET', ton: 'TON',
}

/** GST percentage of a Vyapar tax code. CGST/SGST rows hold half of the GST rate. */
export function taxRate(name: string, rate: unknown): Decimal {
  const r = dec(rate)
  return /^[CS]GST@/i.test(name) ? r.times(2) : r
}

export const stateFromName = (v: string) => (v ? stateOf(v) : '')
export const gstinState = (g: string) => (g.length >= 2 && GST_STATES.some((s) => s.code === g.slice(0, 2)) ? g.slice(0, 2) : '')

export interface ParsedBackup {
  firmName: string
  userVersion: number
  /** First and last transaction date in the file (YYYY-MM-DD), or null when it has none. */
  backupRange: { from: string; to: string } | null
  /** When the backup was last written to (latest change in the file). */
  modifiedOn: string | null
  parties: VyaparParty[]
  items: VyaparItem[]
  skipped: SkippedRow[]
  totals: {
    parties: { receivable: string; payable: string; count: number; customers: number; suppliers: number; both: number }
    items: { count: number; qty: string; negativeCount: number; zeroCount: number; noCostCount: number; value: string }
    /** Vyapar's own stock value over active goods, as the backup holds it. */
    vyaparStockValue: string
  }
  skippedCounts: { inactiveParties: number; inactiveItems: number; services: number; nonParties: number }
  /** Opening balances at the start of Vyapar's financial year, not current balances. */
  accounts: { cashOpening: string; banks: { name: string; opening: string }[] }
  loans: { name: string; opening: string }[]
  warnings: string[]
}

export async function readVyaparBackup(bytes: Uint8Array): Promise<ParsedBackup> {
  const dbBytes = extractDatabase(bytes)
  const SQL = await loadSql()
  let db: Database
  try { db = new SQL.Database(dbBytes) } catch { throw new VyaparBackupError('That file does not look like a Vyapar database.') }
  try {
    const userVersion = checkShape(db)
    return read(db, userVersion)
  } catch (e) {
    if (e instanceof VyaparBackupError) throw e
    throw new VyaparBackupError('That backup could not be read. It may be damaged; create a new one in Vyapar.')
  } finally {
    db.close()
  }
}

function read(db: Database, userVersion: number): ParsedBackup {
  const warnings: string[] = []
  const skipped: SkippedRow[] = []

  const firmName = text(all(db, 'SELECT firm_name FROM kb_firms ORDER BY firm_id LIMIT 1')[0]?.firm_name)
  const range = all(db, 'SELECT MIN(txn_date) AS a, MAX(txn_date) AS b, MAX(txn_date_modified) AS m FROM kb_transactions')[0]
  const backupRange = range?.a && range?.b ? { from: day(range.a), to: day(range.b) } : null
  const modifiedOn = range?.m ? day(range.m) : null

  // ----- parties -----
  const sides = new Map<number, { sale: boolean; purchase: boolean }>()
  for (const r of all(db, 'SELECT txn_name_id AS id, txn_type AS t FROM kb_transactions GROUP BY txn_name_id, txn_type')) {
    const id = Number(r.id), t = Number(r.t)
    const s = sides.get(id) ?? { sale: false, purchase: false }
    if ([1, 3, 21].includes(t)) s.sale = true
    if ([2, 4, 23].includes(t)) s.purchase = true
    sides.set(id, s)
  }

  const parties: VyaparParty[] = []
  const skippedCounts = { inactiveParties: 0, inactiveItems: 0, services: 0, nonParties: 0 }
  const seenParty = new Set<string>()
  let receivable = D0, payable = D0, customers = 0, suppliers = 0, both = 0
  all(db, 'SELECT * FROM kb_names ORDER BY name_id').forEach((r, i) => {
    const row = i + 1
    // name_type 2 rows are Vyapar's expense categories (each has name_expense_type set), not parties.
    if (Number(r.name_type) !== 1) { skippedCounts.nonParties++; return }
    if (Number(r.name_is_active) === 0) { skippedCounts.inactiveParties++; return }
    const name = text(r.full_name)
    if (!name) { skipped.push({ row, name: '', reason: 'No party name' }); return }

    // Vyapar keeps one signed balance: positive is owed to the shop, negative is owed by it.
    const net = dec(r.amount).toDecimalPlaces(2)
    const s = sides.get(Number(r.name_id))
    const direction = net.isZero() ? 'NONE' : net.isNegative() ? 'PAYABLE' : 'RECEIVABLE'
    // BOTH only when the balance is not payable: the ledger posts a BOTH party's opening as receivable.
    let type: VyaparParty['type']
    if (net.isNegative()) type = 'SUPPLIER'
    else if (s?.sale && s.purchase) type = 'BOTH'
    else if (s?.purchase && !s.sale) type = 'SUPPLIER'
    else type = 'CUSTOMER'

    const warn: string[] = []
    let gstin = text(r.name_gstin_number).toUpperCase()
    let phone = text(r.phone_number).replace(/\.0+$/, '')
    let email = text(r.email)
    const address = [text(r.address), text(r.pincode)].filter(Boolean).join(' ').slice(0, 500)
    const limitOn = Number(r.credit_limit_enabled) === 1 && dec(r.credit_limit).greaterThan(0)
    const creditLimit = limitOn ? dec(r.credit_limit).toFixed(2) : ''
    const build = () => partySchema.safeParse({
      type, name, phone, email, gstin, stateCode: gstinState(gstin) || stateFromName(text(r.name_state)),
      billingAddress: address, openingBalance: net.abs().toFixed(2), creditLimit,
    })
    let check = build()
    if (!check.success) {
      const bad = new Set(check.error.issues.map((x) => String(x.path[0])))
      if (bad.has('gstin') && gstin) { warn.push(`GSTIN ${gstin} is not valid and was left out`); gstin = '' }
      if (bad.has('phone') && phone) { warn.push('Phone number is not valid and was left out'); phone = '' }
      if (bad.has('email') && email) { warn.push('Email is not valid and was left out'); email = '' }
      check = build()
    }
    if (!check.success) { skipped.push({ row, name, reason: check.error.issues.map((x) => x.message).join('; ') }); return }

    const key = nameKey(name)
    const duplicate = seenParty.has(key)
    seenParty.add(key)
    if (duplicate) warn.push('Same name appears more than once in the file')
    if (type === 'SUPPLIER' && !net.isZero() && !gstin) warn.push('Supplier has no GSTIN, so GST on its bills will not count as input credit')

    if (net.isPositive() && !net.isZero()) receivable = receivable.plus(net)
    if (net.isNegative()) payable = payable.plus(net.abs())
    if (type === 'SUPPLIER') suppliers++; else if (type === 'BOTH') both++; else customers++
    parties.push({
      row, name, address, gstin, phone, email, stateCode: check.data.stateCode ?? '', type, direction,
      amount: net.abs().toFixed(2), creditLimit, duplicate, warnings: warn,
    })
  })

  // ----- items -----
  const taxes = new Map(all(db, 'SELECT tax_code_id AS id, tax_code_name AS n, tax_rate AS r FROM kb_tax_code').map((t) => [Number(t.id), taxRate(text(t.n), t.r)]))
  const units = new Map(all(db, 'SELECT unit_id AS id, unit_short_name AS n FROM kb_item_units').map((u) => [Number(u.id), text(u.n)]))
  const cats = new Map(all(db, 'SELECT item_category_id AS id, item_category_name AS n FROM kb_item_categories').map((c) => [Number(c.id), text(c.n)]))
  const catOf = new Map<number, string>()
  for (const m of all(db, 'SELECT item_id AS i, category_id AS c FROM kb_item_categories_mapping ORDER BY id')) {
    if (!catOf.has(Number(m.i)) && cats.has(Number(m.c))) catOf.set(Number(m.i), cats.get(Number(m.c))!)
  }

  const items: VyaparItem[] = []
  const seenItem = new Set<string>()
  let qtyTotal = D0, valueTotal = D0, vyaparValue = D0, negativeCount = 0, zeroCount = 0, noCostCount = 0
  all(db, 'SELECT * FROM kb_items ORDER BY item_id').forEach((r, i) => {
    const row = i + 1
    if (Number(r.item_type) !== 1) { skippedCounts.services++; return }
    if (Number(r.item_is_active) === 0) { skippedCounts.inactiveItems++; return }
    const name = text(r.item_name)
    if (!name) { skipped.push({ row, name: '', reason: 'No item name' }); return }

    const warn: string[] = []
    const qty = dec(r.item_stock_quantity).toDecimalPlaces(3)
    const stockValue = dec(r.item_stock_value)
    const rate = r.item_tax_id === null ? D0 : taxes.get(Number(r.item_tax_id)) ?? D0
    // Vyapar: tax type 1 means the price includes tax, 2 (the default) means it does not. This app prices exclusive of GST.
    const exTax = (price: Decimal, inclusiveFlag: unknown, label: string) => {
      if (Number(inclusiveFlag) !== 1 || rate.isZero() || price.isZero()) return price
      warn.push(`${label} included GST in Vyapar: converted to the price without GST`)
      return price.div(rate.div(100).plus(1)).toDecimalPlaces(2)
    }
    const sale = exTax(dec(r.item_sale_unit_price), r.item_tax_type, 'Sale price')
    const wholesale = r.item_wholesale_price === null ? D0 : exTax(dec(r.item_wholesale_price), r.item_tax_type_wholesale_price, 'Wholesale price')
    const buy = exTax(dec(r.item_purchase_unit_price), r.item_tax_type_purchase, 'Purchase price')

    let cost: Decimal | null = null
    if (qty.greaterThan(0) && stockValue.greaterThan(0)) cost = stockValue.div(qty).toDecimalPlaces(4)
    else if (buy.greaterThan(0)) cost = buy
    if (qty.greaterThan(0) && cost === null) { warn.push('No cost in the backup: stock will be valued at 0'); noCostCount++ }
    if (qty.isNegative()) { warn.push(`Negative stock in Vyapar (${qty.toString()}): loaded as 0`); negativeCount++ }
    else if (qty.isZero()) zeroCount++
    const loaded = qty.isNegative() ? D0 : qty

    const unitShort = units.get(Number(r.base_unit_id)) ?? ''
    const unit = UNIT_MAP[unitShort.toLowerCase()] ?? 'PCS'
    if (unitShort && !UNIT_MAP[unitShort.toLowerCase()]) warn.push(`Unit "${unitShort}" is not one of the app's units: PCS used`)
    const hsn = text(r.item_hsn_sac_code).replace(/\.0+$/, '')
    const category = (catOf.get(Number(r.item_id)) ?? cats.get(Number(r.category_id)) ?? '').slice(0, 60)
    const lowStock = dec(r.item_min_stock_quantity)
    const lowStockAt = lowStock.greaterThan(0) ? lowStock.toString() : ''

    const input = {
      name, unit, salePrice: sale.toFixed(2), wholesalePrice: wholesale.greaterThan(0) ? wholesale.toFixed(2) : '',
      category, hsnCode: hsn, purchasePrice: cost ? cost.toString() : '', gstRatePct: rate.toString(),
      openingStock: loaded.toString(), lowStockAt,
    }
    let check = itemSchema.safeParse(input)
    if (!check.success && check.error.issues.some((x) => x.path[0] === 'hsnCode') && hsn) {
      warn.push(`HSN "${hsn}" is not valid and was left out`)
      input.hsnCode = ''
      check = itemSchema.safeParse(input)
    }
    if (!check.success) { skipped.push({ row, name, reason: check.error.issues.map((x) => `${String(x.path[0])}: ${x.message}`).join('; ') }); return }
    if (sale.isZero()) warn.push('No sale price in the backup: set to 0, fix it on the item later')

    const key = nameKey(name)
    const duplicate = seenItem.has(key)
    seenItem.add(key)
    if (duplicate) warn.push('Same name appears more than once in the file')

    qtyTotal = qtyTotal.plus(qty)
    if (cost !== null) valueTotal = valueTotal.plus(loaded.times(cost))
    vyaparValue = vyaparValue.plus(stockValue)
    items.push({
      row, name, fileQty: qty.toString(), qty: loaded.toString(), cost: cost ? cost.toString() : '',
      salePrice: check.data.salePrice.toString(), unit, category, hsn: input.hsnCode,
      wholesalePrice: input.wholesalePrice, gstRatePct: rate.toString(), lowStockAt, duplicate, warnings: warn,
    })
  })

  // ----- cash, banks, loans (hints only) -----
  const pay = all(db, 'SELECT paymentType_name AS n, paymentType_type AS t, paymentType_opening_balance AS o FROM kb_paymentTypes ORDER BY paymentType_id')
  const cashOpening = pay.filter((p) => text(p.t).toUpperCase() === 'CASH').reduce((t, p) => t.plus(dec(p.o)), D0)
  const banks = pay
    .filter((p) => !['CASH', 'CHEQUE'].includes(text(p.t).toUpperCase()))
    .map((p) => ({ name: text(p.n), opening: dec(p.o).toFixed(2) }))
  const loans = all(db, 'SELECT loan_account_name AS n, opening_bal AS o FROM loan_accounts ORDER BY loan_account_id')
    .map((l) => ({ name: text(l.n), opening: dec(l.o).toFixed(2) }))

  if (skippedCounts.inactiveParties) warnings.push(`${skippedCounts.inactiveParties} inactive part${skippedCounts.inactiveParties === 1 ? 'y was' : 'ies were'} left out.`)
  if (skippedCounts.inactiveItems) warnings.push(`${skippedCounts.inactiveItems} inactive item(s) were left out.`)
  if (skippedCounts.services) warnings.push(`${skippedCounts.services} service item(s) were left out (they have no stock).`)
  if (skippedCounts.nonParties) warnings.push(`${skippedCounts.nonParties} Vyapar expense categor${skippedCounts.nonParties === 1 ? 'y was' : 'ies were'} left out (they are not parties).`)
  if (noCostCount) warnings.push(`${noCostCount} item(s) have stock but no cost in the backup and will be valued at 0.`)

  return {
    firmName, userVersion, backupRange, modifiedOn, parties, items, skipped,
    totals: {
      parties: { receivable: receivable.toFixed(2), payable: payable.toFixed(2), count: parties.length, customers, suppliers, both },
      items: { count: items.length, qty: qtyTotal.toString(), negativeCount, zeroCount, noCostCount, value: valueTotal.toFixed(2) },
      vyaparStockValue: vyaparValue.toFixed(2),
    },
    skippedCounts,
    accounts: { cashOpening: cashOpening.toFixed(2), banks },
    loans,
    warnings,
  }
}
