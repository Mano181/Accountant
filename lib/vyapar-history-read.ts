import Decimal from 'decimal.js'
import type { Database } from 'sql.js'
import { itemSchema } from './schemas/item'
import { partySchema } from './schemas/party'
import {
  UNIT_MAP, VyaparBackupError, all, checkShape, day, dec, extractDatabase, gstinState, loadSql, stateFromName, taxRate, text,
} from './vyapar-backup'

/**
 * The whole history of a Vyapar backup as typed rows: masters, every document with its lines, the link tables,
 * and payments, expenses, loans and cash adjustments carried through untouched for the next import step.
 * Pure: no database, nothing logged. Types and totals follow the data-verified spec
 * (vyapar-history-analysis.md sections 1 to 3). Money and quantities are decimal strings.
 */

/** kb_transactions.txn_type */
export const TXN = {
  SALE: 1, PURCHASE: 2, PAYMENT_IN: 3, PAYMENT_OUT: 4, OPENING_RECEIVABLE: 5, OPENING_PAYABLE: 6, EXPENSE: 7,
  CREDIT_NOTE: 21, DEBIT_NOTE: 23, SALE_ORDER: 24, ESTIMATE: 27, CHALLAN: 30, CANCELLED_SALE: 65, PROFORMA: 83,
} as const

/** Tables and columns the history reader needs on top of what the master reader checks. */
const REQUIRED_HISTORY: Record<string, string[]> = {
  kb_transactions: [
    'txn_cash_amount', 'txn_balance_amount', 'txn_discount_percent', 'txn_tax_percent', 'txn_discount_amount', 'txn_tax_amount',
    'txn_due_date', 'txn_description', 'txn_payment_type_id', 'txn_payment_reference', 'txn_ref_number_char', 'txn_status',
    'txn_ac1_amount', 'txn_ac2_amount', 'txn_ac3_amount', 'txn_invoice_prefix', 'txn_tax_id', 'txn_reverse_charge',
    'txn_place_of_supply', 'txn_round_off_amount', 'txn_return_ref_number', 'txn_eway_bill_number', 'txn_payment_status',
    'txn_prefix_id', 'txn_tax_inclusive', 'txn_category_id', 'ac1_name', 'ac2_name', 'ac3_name',
    'ac1_tax_amount', 'ac2_tax_amount', 'ac3_tax_amount', 'ac1_tax_id', 'ac2_tax_id', 'ac3_tax_id', 'txn_sub_type',
  ],
  kb_lineitems: ['lineitem_id', 'lineitem_txn_id', 'item_id', 'quantity', 'priceperunit', 'total_amount', 'lineitem_tax_amount', 'lineitem_discount_amount', 'lineitem_unit_id', 'lineitem_tax_id', 'lineitem_discount_percent', 'lineitem_description'],
  kb_txn_links: ['txn_links_id', 'txn_links_txn_1_id', 'txn_links_txn_2_id', 'txn_links_amount', 'txn_links_txn_1_type', 'txn_links_txn_2_type'],
  txn_payment_mapping: ['id', 'payment_id', 'txn_id', 'amount', 'payment_reference'],
  kb_linked_transactions: ['linked_id', 'txn_source_id', 'txn_destination_id'],
  kb_item_adjustments: ['item_adj_id', 'item_adj_item_id', 'item_adj_type', 'item_adj_quantity', 'item_adj_date', 'item_adj_description', 'item_adj_atprice'],
  kb_prefix: ['prefix_id', 'prefix_value'],
  kb_cash_adjustments: ['cash_adj_id', 'cash_adj_type', 'cash_adj_amount', 'cash_adj_date', 'cash_adj_description'],
  loan_transactions: ['loan_txn_id', 'loan_account_id', 'loan_txn_type', 'principal_amount', 'interest_amount', 'txn_date', 'txn_desc'],
  loan_accounts: ['loan_account_id', 'lender', 'opening_date', 'interest_rate', 'term_duration'],
}

const D0 = new Decimal(0)
const n = (v: unknown) => Number(v ?? 0) || 0
const d2 = (v: unknown) => dec(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
const iso = (v: unknown) => { const s = day(v); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '' }

export interface HistoryLine {
  /** Vyapar item id, or null when the line has no (goods) item. */
  itemId: number | null
  qty: string
  /** Price per unit as typed, before discount and tax. */
  price: string
  discountAmount: string
  discountPercent: string
  taxAmount: string
  /** GST percentage of the line's tax code ('0' when none). */
  taxRate: string
  igst: boolean
  total: string
  /** The line's own unit, as this app names it ('' when Vyapar had none). */
  unit: string
  description: string
}

export interface ExtraCharge { name: string; amount: string; taxAmount: string; taxRate: string; igst: boolean }

export interface HistoryDoc {
  txnId: number
  type: number
  date: string
  /** Vyapar name id, or null when the document has no party. */
  partyId: number | null
  /** Received at the time of the sale/purchase. */
  cash: string
  /** Unpaid at entry (static; not reduced by later payments). */
  balance: string
  /** cash + balance, rounded to paise: the document's stored total. */
  total: string
  dueDate: string | null
  description: string
  paymentTypeId: number | null
  paymentReference: string
  /** Prefix + sequence exactly as Vyapar prints it ('' when the document has none). */
  number: string
  prefix: string
  sequence: string
  /** txn_status: 1 normal, 2 open, 4 converted (orders, estimates, proformas, challans). */
  status: number
  paymentStatus: number
  discountAmount: string
  discountPercent: string
  /** Document-level GST. */
  taxAmount: string
  taxPercent: string
  taxRate: string
  taxIgst: boolean
  extras: ExtraCharge[]
  roundOff: string
  taxInclusive: number
  placeOfSupply: string
  returnRefNumber: string
  ewayBillNo: string
  reverseCharge: boolean
  lines: HistoryLine[]
}

export interface HistoryParty {
  nameId: number
  name: string
  phone: string
  email: string
  gstin: string
  stateCode: string
  address: string
  creditLimit: string
  /** kb_names.amount: the CURRENT signed balance (positive = receivable). Never used as an opening. */
  currentBalance: string
  /** Opening at the financial year's start from the type 5 and 6 rows (receivable minus payable, signed). */
  opening: string
  openingDate: string | null
  type: 'CUSTOMER' | 'SUPPLIER' | 'BOTH'
  warnings: string[]
}

export interface HistoryItem {
  itemId: number
  name: string
  unit: string
  salePrice: string
  wholesalePrice: string
  hsn: string
  gstRatePct: string
  category: string
  lowStockAt: string
  /** Vyapar's own current quantity and value, for reconciliation. */
  fileQty: string
  fileValue: string
  warnings: string[]
}

export interface HistoryOpeningStock { itemId: number; qty: string; value: string; date: string }
export interface HistoryAdjustment { id: number; itemId: number; kind: 'ADD' | 'REDUCE'; qty: string; atPrice: string; date: string; description: string }

export interface HistoryPayment {
  txnId: number; type: number; date: string; partyId: number | null; amount: string; number: string
  reference: string; description: string; paymentTypeId: number | null; status: number; subType: number
}
export interface HistoryExpense {
  txnId: number; date: string; categoryId: number | null; categoryName: string; total: string; roundOff: string
  description: string; lines: { itemName: string; qty: string; price: string; total: string }[]
}
export interface HistoryLoanAccount { id: number; name: string; lender: string; opening: string; openingDate: string | null; interestRate: string; termMonths: number }
export interface HistoryLoanTxn { id: number; accountId: number; type: number; principal: string; interest: string; date: string; description: string }
export interface HistoryCashAdjustment { id: number; type: number; amount: string; date: string; description: string }
export interface HistoryTxnLink { id: number; txn1: number; txn2: number; amount: string; type1: number; type2: number }
export interface HistoryPaymentMapping { id: number; paymentId: number; txnId: number; amount: string; reference: string }
export interface HistoryLinkedTxn { id: number; source: number; destination: number }

export interface VyaparHistory {
  firmName: string
  userVersion: number
  backupRange: { from: string; to: string } | null
  cash: { name: string; opening: string; date: string | null }
  parties: HistoryParty[]
  items: HistoryItem[]
  /** Importable items only. Rows that failed validation, by Vyapar id. */
  skippedItems: { itemId: number; reason: string }[]
  openingStock: HistoryOpeningStock[]
  adjustments: HistoryAdjustment[]
  sales: HistoryDoc[]
  cancelledSales: HistoryDoc[]
  purchases: HistoryDoc[]
  creditNotes: HistoryDoc[]
  debitNotes: HistoryDoc[]
  estimates: HistoryDoc[]
  proformas: HistoryDoc[]
  saleOrders: HistoryDoc[]
  challans: HistoryDoc[]
  txnLinks: HistoryTxnLink[]
  paymentMappings: HistoryPaymentMapping[]
  linkedTxns: HistoryLinkedTxn[]
  paymentsIn: HistoryPayment[]
  paymentsOut: HistoryPayment[]
  expenses: HistoryExpense[]
  loanAccounts: HistoryLoanAccount[]
  loanTxns: HistoryLoanTxn[]
  cashAdjustments: HistoryCashAdjustment[]
  /** Item ids of services and other rows that are not goods (their lines import as free text). */
  nonGoodsItemNames: Record<number, string>
  /** Count and stored-total sum per document group, for the reader's sanity check. */
  totals: Record<string, { count: number; total: string }>
}

export async function readVyaparHistory(bytes: Uint8Array): Promise<VyaparHistory> {
  const dbBytes = extractDatabase(bytes)
  const SQL = await loadSql()
  let db: Database
  try { db = new SQL.Database(dbBytes) } catch { throw new VyaparBackupError('That file does not look like a Vyapar database.') }
  try {
    const userVersion = checkShape(db, REQUIRED_HISTORY)
    return readHistory(db, userVersion)
  } catch (e) {
    if (e instanceof VyaparBackupError) throw e
    throw new VyaparBackupError('That backup could not be read. It may be damaged; create a new one in Vyapar.')
  } finally {
    db.close()
  }
}

function readHistory(db: Database, userVersion: number): VyaparHistory {
  const firmName = text(all(db, 'SELECT firm_name FROM kb_firms ORDER BY firm_id LIMIT 1')[0]?.firm_name)
  const range = all(db, 'SELECT MIN(txn_date) AS a, MAX(txn_date) AS b FROM kb_transactions')[0]
  const backupRange = range?.a && range?.b ? { from: day(range.a), to: day(range.b) } : null

  // ----- lookups -----
  const taxes = new Map(all(db, 'SELECT tax_code_id AS id, tax_code_name AS n, tax_rate AS r FROM kb_tax_code').map((t) => [
    Number(t.id), { rate: taxRate(text(t.n), t.r), igst: /^IGST/i.test(text(t.n)) },
  ]))
  const taxOf = (id: unknown) => (id === null || id === undefined ? undefined : taxes.get(Number(id)))
  const units = new Map(all(db, 'SELECT unit_id AS id, unit_short_name AS n FROM kb_item_units').map((u) => [Number(u.id), text(u.n)]))
  const appUnit = (id: unknown) => UNIT_MAP[(units.get(Number(id)) ?? '').toLowerCase()] ?? ''
  const prefixes = new Map(all(db, 'SELECT prefix_id AS id, prefix_value AS v FROM kb_prefix').map((p) => [Number(p.id), text(p.v)]))
  const cats = new Map(all(db, 'SELECT item_category_id AS id, item_category_name AS n FROM kb_item_categories').map((c) => [Number(c.id), text(c.n)]))
  const catOf = new Map<number, string>()
  for (const m of all(db, 'SELECT item_id AS i, category_id AS c FROM kb_item_categories_mapping ORDER BY id')) {
    if (!catOf.has(Number(m.i)) && cats.has(Number(m.c))) catOf.set(Number(m.i), cats.get(Number(m.c))!)
  }

  // ----- items (goods only; services keep a name so their lines can import as text) -----
  const items: HistoryItem[] = []
  const skippedItems: VyaparHistory['skippedItems'] = []
  const nonGoodsItemNames: Record<number, string> = {}
  for (const r of all(db, 'SELECT * FROM kb_items ORDER BY item_id')) {
    const itemId = Number(r.item_id)
    const name = text(r.item_name)
    if (Number(r.item_type) !== 1) { nonGoodsItemNames[itemId] = name; continue }
    if (!name) { skippedItems.push({ itemId, reason: 'No item name' }); continue }
    const warn: string[] = []
    const rate = r.item_tax_id === null ? D0 : taxOf(r.item_tax_id)?.rate ?? D0
    // Vyapar tax type 1 = the price includes tax. This app prices exclusive of GST.
    const exTax = (price: Decimal, flag: unknown) =>
      Number(flag) !== 1 || rate.isZero() || price.isZero() ? price : price.div(rate.div(100).plus(1)).toDecimalPlaces(2)
    const sale = exTax(dec(r.item_sale_unit_price), r.item_tax_type)
    const wholesale = r.item_wholesale_price === null ? D0 : exTax(dec(r.item_wholesale_price), r.item_tax_type_wholesale_price)
    const unitShort = units.get(Number(r.base_unit_id)) ?? ''
    const unit = UNIT_MAP[unitShort.toLowerCase()] ?? 'PCS'
    const lowStock = dec(r.item_min_stock_quantity)
    let hsn = text(r.item_hsn_sac_code).replace(/\.0+$/, '')
    const input = {
      name, unit, salePrice: sale.toFixed(2), wholesalePrice: wholesale.greaterThan(0) ? wholesale.toFixed(2) : '',
      category: (catOf.get(itemId) ?? cats.get(Number(r.category_id)) ?? '').slice(0, 60), hsnCode: hsn, purchasePrice: '',
      gstRatePct: rate.toString(), openingStock: '0', lowStockAt: lowStock.greaterThan(0) ? lowStock.toString() : '',
    }
    let check = itemSchema.safeParse(input)
    if (!check.success && hsn && check.error.issues.some((x) => x.path[0] === 'hsnCode')) {
      warn.push('HSN is not valid and was left out')
      hsn = ''; input.hsnCode = ''
      check = itemSchema.safeParse(input)
    }
    if (!check.success) { skippedItems.push({ itemId, reason: check.error.issues.map((x) => `${String(x.path[0])}: ${x.message}`).join('; ') }); continue }
    if (unitShort && !UNIT_MAP[unitShort.toLowerCase()]) warn.push('Unit is not one of the app\'s units: PCS used')
    items.push({
      itemId, name, unit, salePrice: check.data.salePrice.toString(), wholesalePrice: input.wholesalePrice, hsn,
      gstRatePct: rate.toString(), category: input.category, lowStockAt: input.lowStockAt,
      fileQty: dec(r.item_stock_quantity).toDecimalPlaces(3).toString(), fileValue: dec(r.item_stock_value).toString(), warnings: warn,
    })
  }
  const goods = new Set(items.map((i) => i.itemId))
  const itemBuy = new Map(all(db, 'SELECT item_id AS i, item_purchase_unit_price AS p FROM kb_items').map((r) => [Number(r.i), dec(r.p)]))

  // ----- opening stock and adjustments -----
  const openingByItem = new Map<number, { qty: Decimal; value: Decimal; date: string }>()
  const adjustments: HistoryAdjustment[] = []
  for (const r of all(db, 'SELECT * FROM kb_item_adjustments ORDER BY item_adj_id')) {
    const itemId = Number(r.item_adj_item_id), type = Number(r.item_adj_type)
    if (!goods.has(itemId)) continue
    const qty = dec(r.item_adj_quantity), price = dec(r.item_adj_atprice), date = iso(r.item_adj_date)
    if (type === 10) {
      const cost = price.greaterThan(0) ? price : itemBuy.get(itemId) ?? D0
      const cur = openingByItem.get(itemId) ?? { qty: D0, value: D0, date }
      openingByItem.set(itemId, { qty: cur.qty.plus(qty), value: cur.value.plus(qty.times(cost)), date: cur.date < date ? cur.date : date })
    } else if (type === 11 || type === 12) {
      adjustments.push({ id: Number(r.item_adj_id), itemId, kind: type === 11 ? 'ADD' : 'REDUCE', qty: qty.toString(), atPrice: price.toString(), date, description: text(r.item_adj_description) })
    }
  }
  const openingStock = [...openingByItem].filter(([, o]) => o.qty.greaterThan(0)).map(([itemId, o]) => ({
    itemId, qty: o.qty.toDecimalPlaces(3).toString(), value: o.value.toDecimalPlaces(4).toString(), date: o.date,
  }))

  // ----- documents -----
  const linesByTxn = new Map<number, HistoryLine[]>()
  for (const l of all(db, 'SELECT * FROM kb_lineitems ORDER BY lineitem_id')) {
    const t = Number(l.lineitem_txn_id)
    const id = l.item_id === null ? null : Number(l.item_id)
    const tax = taxOf(l.lineitem_tax_id)
    const row: HistoryLine = {
      itemId: id !== null && goods.has(id) ? id : null,
      qty: dec(l.quantity).toString(), price: dec(l.priceperunit).toString(),
      discountAmount: dec(l.lineitem_discount_amount).toString(), discountPercent: dec(l.lineitem_discount_percent).toString(),
      taxAmount: dec(l.lineitem_tax_amount).toString(), taxRate: (tax?.rate ?? D0).toString(), igst: tax?.igst ?? false,
      total: dec(l.total_amount).toString(), unit: appUnit(l.lineitem_unit_id),
      description: (id !== null && nonGoodsItemNames[id]) || text(l.lineitem_description),
    }
    const list = linesByTxn.get(t) ?? []
    list.push(row)
    linesByTxn.set(t, list)
  }

  const groups: Record<number, HistoryDoc[]> = {}
  const payments: HistoryPayment[] = []
  const expenseRows: Record<string, unknown>[] = []
  const opening = new Map<number, { amount: Decimal; date: string }>()
  const sides = new Map<number, { sale: boolean; purchase: boolean }>()
  const side = (id: number | null, k: 'sale' | 'purchase') => {
    if (id === null) return
    const s = sides.get(id) ?? { sale: false, purchase: false }
    s[k] = true
    sides.set(id, s)
  }

  for (const r of all(db, 'SELECT * FROM kb_transactions ORDER BY txn_id')) {
    const type = Number(r.txn_type), txnId = Number(r.txn_id)
    const partyId = r.txn_name_id === null || Number(r.txn_name_id) === 0 ? null : Number(r.txn_name_id)
    const total = d2(dec(r.txn_cash_amount).plus(dec(r.txn_balance_amount)))
    const date = iso(r.txn_date)
    if (type === TXN.OPENING_RECEIVABLE || type === TXN.OPENING_PAYABLE) {
      if (partyId !== null) {
        const cur = opening.get(partyId) ?? { amount: D0, date }
        opening.set(partyId, { amount: cur.amount.plus(type === TXN.OPENING_RECEIVABLE ? total : total.negated()), date: cur.date && cur.date < date ? cur.date : date })
      }
      continue
    }
    if ([TXN.PAYMENT_IN, TXN.PAYMENT_OUT].includes(type as 3 | 4)) {
      payments.push({
        txnId, type, date, partyId, amount: dec(r.txn_cash_amount).toString(), number: text(r.txn_invoice_prefix || prefixes.get(Number(r.txn_prefix_id))) + text(r.txn_ref_number_char),
        reference: text(r.txn_payment_reference), description: text(r.txn_description), paymentTypeId: r.txn_payment_type_id === null ? null : Number(r.txn_payment_type_id),
        status: n(r.txn_status), subType: n(r.txn_sub_type),
      })
      if (partyId !== null) side(partyId, type === TXN.PAYMENT_IN ? 'sale' : 'purchase')
      continue
    }
    if (type === TXN.EXPENSE) { expenseRows.push(r); continue }

    const prefix = text(r.txn_invoice_prefix) || text(prefixes.get(Number(r.txn_prefix_id)))
    const sequence = text(r.txn_ref_number_char)
    const docTax = taxOf(r.txn_tax_id)
    const extras: ExtraCharge[] = [1, 2, 3].map((i) => {
      const t = taxOf(r[`ac${i}_tax_id`])
      return { name: text(r[`ac${i}_name`]), amount: dec(r[`txn_ac${i}_amount`]).toString(), taxAmount: dec(r[`ac${i}_tax_amount`]).toString(), taxRate: (t?.rate ?? D0).toString(), igst: t?.igst ?? false }
    })
    const doc: HistoryDoc = {
      txnId, type, date, partyId,
      cash: dec(r.txn_cash_amount).toString(), balance: dec(r.txn_balance_amount).toString(), total: total.toFixed(2),
      dueDate: iso(r.txn_due_date) || null, description: text(r.txn_description),
      paymentTypeId: r.txn_payment_type_id === null ? null : Number(r.txn_payment_type_id), paymentReference: text(r.txn_payment_reference),
      number: sequence ? prefix + sequence : '', prefix, sequence, status: n(r.txn_status), paymentStatus: n(r.txn_payment_status),
      discountAmount: dec(r.txn_discount_amount).toString(), discountPercent: dec(r.txn_discount_percent).toString(),
      taxAmount: dec(r.txn_tax_amount).toString(), taxPercent: dec(r.txn_tax_percent).toString(),
      taxRate: (docTax?.rate ?? D0).toString(), taxIgst: docTax?.igst ?? false, extras,
      roundOff: dec(r.txn_round_off_amount).toString(), taxInclusive: n(r.txn_tax_inclusive),
      placeOfSupply: text(r.txn_place_of_supply), returnRefNumber: text(r.txn_return_ref_number), ewayBillNo: text(r.txn_eway_bill_number),
      reverseCharge: Number(r.txn_reverse_charge) === 1, lines: linesByTxn.get(txnId) ?? [],
    }
    ;(groups[type] ??= []).push(doc)
    if ([TXN.SALE, TXN.CREDIT_NOTE, TXN.SALE_ORDER, TXN.ESTIMATE, TXN.CHALLAN, TXN.PROFORMA].includes(type as 1)) side(partyId, 'sale')
    if ([TXN.PURCHASE, TXN.DEBIT_NOTE].includes(type as 2)) side(partyId, 'purchase')
  }

  // ----- parties -----
  const parties: HistoryParty[] = []
  for (const r of all(db, 'SELECT * FROM kb_names ORDER BY name_id')) {
    // name_type 2 rows are Vyapar's expense categories, not parties.
    if (Number(r.name_type) !== 1) continue
    const nameId = Number(r.name_id)
    const name = text(r.full_name)
    if (!name) continue
    const op = opening.get(nameId)
    const net = op?.amount ?? D0
    const s = sides.get(nameId)
    // The ledger posts a BOTH party's opening as receivable and a supplier's as payable, so the opening's sign decides.
    let type: HistoryParty['type']
    if (net.isNegative()) type = 'SUPPLIER'
    else if (net.greaterThan(0)) type = s?.purchase ? 'BOTH' : 'CUSTOMER'
    else if (s?.sale && s.purchase) type = 'BOTH'
    else if (s?.purchase && !s.sale) type = 'SUPPLIER'
    else type = 'CUSTOMER'

    const warn: string[] = []
    let gstin = text(r.name_gstin_number).toUpperCase()
    let phone = text(r.phone_number).replace(/\.0+$/, '')
    let email = text(r.email)
    const limitOn = Number(r.credit_limit_enabled) === 1 && dec(r.credit_limit).greaterThan(0)
    const build = () => partySchema.safeParse({
      type, name, phone, email, gstin, stateCode: gstinState(gstin) || stateFromName(text(r.name_state)),
      billingAddress: [text(r.address), text(r.pincode)].filter(Boolean).join(' ').slice(0, 500), openingBalance: net.abs().toFixed(2),
      creditLimit: limitOn ? dec(r.credit_limit).toFixed(2) : '',
    })
    let check = build()
    if (!check.success) {
      const bad = new Set(check.error.issues.map((x) => String(x.path[0])))
      if (bad.has('gstin') && gstin) { warn.push('GSTIN is not valid and was left out'); gstin = '' }
      if (bad.has('phone') && phone) { warn.push('Phone number is not valid and was left out'); phone = '' }
      if (bad.has('email') && email) { warn.push('Email is not valid and was left out'); email = '' }
      check = build()
    }
    if (!check.success) { warn.push(`Party was skipped: ${check.error.issues.map((x) => x.message).join('; ')}`); continue }
    if (net.isNegative() && s?.sale) warn.push('Payable opening on a party that also sells')
    parties.push({
      nameId, name, phone, email, gstin, stateCode: check.data.stateCode ?? '',
      address: check.data.billingAddress ?? '', creditLimit: limitOn ? dec(r.credit_limit).toFixed(2) : '',
      currentBalance: dec(r.amount).toDecimalPlaces(2).toString(), opening: net.toFixed(2), openingDate: op?.date ?? null, type, warnings: warn,
    })
  }

  // ----- expenses, loans, cash adjustments (carried through for the next step) -----
  const catNames = new Map(all(db, 'SELECT name_id AS id, full_name AS n FROM kb_names WHERE name_type = 2').map((c) => [Number(c.id), text(c.n)]))
  const expenses: HistoryExpense[] = expenseRows.map((r) => ({
    txnId: Number(r.txn_id), date: iso(r.txn_date), categoryId: r.txn_category_id === null ? null : Number(r.txn_category_id),
    categoryName: catNames.get(Number(r.txn_category_id)) ?? '', total: d2(dec(r.txn_cash_amount).plus(dec(r.txn_balance_amount))).toFixed(2),
    roundOff: dec(r.txn_round_off_amount).toString(), description: text(r.txn_description),
    lines: (linesByTxn.get(Number(r.txn_id)) ?? []).map((l) => ({ itemName: l.description, qty: l.qty, price: l.price, total: l.total })),
  }))

  const pay = all(db, 'SELECT paymentType_name AS n, paymentType_type AS t, paymentType_opening_balance AS o, paymentType_opening_date AS d FROM kb_paymentTypes ORDER BY paymentType_id')
  const cashRow = pay.find((p) => text(p.t).toUpperCase() === 'CASH')
  const cash = { name: text(cashRow?.n) || 'Cash', opening: dec(cashRow?.o).toFixed(2), date: cashRow ? iso(cashRow.d) || null : null }

  const totals: VyaparHistory['totals'] = {}
  const sum = (key: string, docs: HistoryDoc[]) => { totals[key] = { count: docs.length, total: docs.reduce((t, x) => t.plus(x.total), D0).toFixed(2) } }
  const g = (t: number) => groups[t] ?? []
  sum('sales', g(TXN.SALE)); sum('cancelledSales', g(TXN.CANCELLED_SALE)); sum('purchases', g(TXN.PURCHASE))
  sum('creditNotes', g(TXN.CREDIT_NOTE)); sum('debitNotes', g(TXN.DEBIT_NOTE)); sum('estimates', g(TXN.ESTIMATE))
  sum('proformas', g(TXN.PROFORMA)); sum('saleOrders', g(TXN.SALE_ORDER)); sum('challans', g(TXN.CHALLAN))

  return {
    firmName, userVersion, backupRange, cash, parties, items, skippedItems, openingStock, adjustments,
    sales: g(TXN.SALE), cancelledSales: g(TXN.CANCELLED_SALE), purchases: g(TXN.PURCHASE), creditNotes: g(TXN.CREDIT_NOTE),
    debitNotes: g(TXN.DEBIT_NOTE), estimates: g(TXN.ESTIMATE), proformas: g(TXN.PROFORMA), saleOrders: g(TXN.SALE_ORDER), challans: g(TXN.CHALLAN),
    txnLinks: all(db, 'SELECT * FROM kb_txn_links ORDER BY txn_links_id').map((l) => ({
      id: Number(l.txn_links_id), txn1: Number(l.txn_links_txn_1_id), txn2: Number(l.txn_links_txn_2_id), amount: dec(l.txn_links_amount).toString(),
      type1: Number(l.txn_links_txn_1_type), type2: Number(l.txn_links_txn_2_type),
    })),
    paymentMappings: all(db, 'SELECT * FROM txn_payment_mapping ORDER BY id').map((m) => ({
      id: Number(m.id), paymentId: Number(m.payment_id), txnId: Number(m.txn_id), amount: dec(m.amount).toString(), reference: text(m.payment_reference),
    })),
    linkedTxns: all(db, 'SELECT * FROM kb_linked_transactions ORDER BY linked_id').map((l) => ({
      id: Number(l.linked_id), source: Number(l.txn_source_id), destination: Number(l.txn_destination_id),
    })),
    paymentsIn: payments.filter((p) => p.type === TXN.PAYMENT_IN), paymentsOut: payments.filter((p) => p.type === TXN.PAYMENT_OUT),
    expenses,
    loanAccounts: all(db, 'SELECT * FROM loan_accounts ORDER BY loan_account_id').map((l) => ({
      id: Number(l.loan_account_id), name: text(l.loan_account_name), lender: text(l.lender), opening: dec(l.opening_bal).toFixed(2),
      openingDate: iso(l.opening_date) || null, interestRate: dec(l.interest_rate).toString(), termMonths: n(l.term_duration),
    })),
    loanTxns: all(db, 'SELECT * FROM loan_transactions ORDER BY loan_txn_id').map((l) => ({
      id: Number(l.loan_txn_id), accountId: Number(l.loan_account_id), type: Number(l.loan_txn_type), principal: dec(l.principal_amount).toString(),
      interest: dec(l.interest_amount).toString(), date: iso(l.txn_date), description: text(l.txn_desc),
    })),
    cashAdjustments: all(db, 'SELECT * FROM kb_cash_adjustments ORDER BY cash_adj_id').map((c) => ({
      id: Number(c.cash_adj_id), type: Number(c.cash_adj_type), amount: dec(c.cash_adj_amount).toString(), date: iso(c.cash_adj_date), description: text(c.cash_adj_description),
    })),
    nonGoodsItemNames, totals,
  }
}
