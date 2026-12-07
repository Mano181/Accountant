import { zipSync } from 'fflate'
import initSqlJs from 'sql.js'
import { readFileSync } from 'node:fs'

/**
 * A synthetic Vyapar database with every transaction type, links, a cancelled sale, document discount,
 * document-level GST, extra charges, round-off and amount-only returns. Same table and column names as the
 * real file, fake names and amounts. Totals worked out by hand in the comments.
 */
const SCHEMA = `
create table kb_names (name_id integer primary key, full_name text, phone_number text, email text, amount double, address text, name_type integer default 1, name_gstin_number text default '', name_state text default '', credit_limit integer, credit_limit_enabled integer default 0, name_is_active integer default 1, pincode text default '', name_expense_type text);
create table kb_items (item_id integer primary key, item_name text, item_sale_unit_price double, item_purchase_unit_price double, item_stock_quantity double default 0, item_stock_value double default 0, item_min_stock_quantity double default 0, item_hsn_sac_code text default '', item_tax_id integer, item_tax_type integer default 2, item_tax_type_purchase integer default 2, item_wholesale_price double, item_tax_type_wholesale_price integer default 2, base_unit_id integer, category_id integer, item_is_active integer default 1, item_type integer default 1);
create table kb_tax_code (tax_code_id integer primary key, tax_code_name text, tax_rate double);
create table kb_item_units (unit_id integer primary key, unit_short_name text);
create table kb_item_categories (item_category_id integer primary key, item_category_name text);
create table kb_item_categories_mapping (id integer primary key, item_id integer, category_id integer);
create table kb_transactions (txn_id integer primary key, txn_name_id integer, txn_type integer, txn_date text, txn_date_modified text default '2026-07-01 10:00:00',
  txn_cash_amount double default 0, txn_balance_amount double default 0, txn_discount_percent double default 0, txn_tax_percent double default 0, txn_discount_amount double default 0, txn_tax_amount double default 0,
  txn_due_date text, txn_description text default '', txn_payment_type_id integer, txn_payment_reference text default '', txn_ref_number_char text default '', txn_status integer default 1,
  txn_ac1_amount double default 0, txn_ac2_amount double default 0, txn_ac3_amount double default 0, txn_invoice_prefix text default '', txn_tax_id integer, txn_reverse_charge integer default 0,
  txn_place_of_supply text default '', txn_round_off_amount double default 0, txn_return_ref_number text default '', txn_eway_bill_number text default '', txn_payment_status integer default 1,
  txn_prefix_id integer, txn_tax_inclusive integer default 2, txn_category_id integer, ac1_name text default 'Shipping', ac2_name text default 'Packaging', ac3_name text default '',
  ac1_tax_amount double default 0, ac2_tax_amount double default 0, ac3_tax_amount double default 0, ac1_tax_id integer, ac2_tax_id integer, ac3_tax_id integer, txn_sub_type integer default 0);
create table kb_lineitems (lineitem_id integer primary key, lineitem_txn_id integer, item_id integer, quantity double, priceperunit double, total_amount double, lineitem_tax_amount double default 0, lineitem_discount_amount double default 0, lineitem_unit_id integer, lineitem_tax_id integer, lineitem_discount_percent double default 0, lineitem_description text default '');
create table kb_txn_links (txn_links_id integer primary key, txn_links_txn_1_id integer, txn_links_txn_2_id integer, txn_links_amount double, txn_links_txn_1_type integer, txn_links_txn_2_type integer, txn_links_closed_txn_ref_id integer);
create table txn_payment_mapping (id integer primary key, payment_id integer, cheque_id integer, txn_id integer, amount double, payment_reference text);
create table kb_linked_transactions (linked_id integer primary key, txn_source_id integer, txn_destination_id integer, txns_linked_date text);
create table kb_item_adjustments (item_adj_id integer primary key, item_adj_item_id integer, item_adj_type integer, item_adj_quantity double, item_adj_date text, item_adj_description text default '', item_adj_atprice double default 0);
create table kb_prefix (prefix_id integer primary key, prefix_firm_id integer, prefix_txn_type integer, prefix_value text, prefix_is_default integer);
create table kb_cash_adjustments (cash_adj_id integer primary key, cash_adj_type integer, cash_adj_amount double, cash_adj_date text, cash_adj_description text default '');
create table loan_transactions (loan_txn_id integer primary key, loan_account_id integer, loan_txn_type integer, principal_amount double, interest_amount double, txn_date text, txn_desc text default '');
create table loan_accounts (loan_account_id integer primary key, loan_account_name text, lender text default '', opening_bal double, opening_date text, interest_rate double default 0, term_duration integer default 0);
create table kb_firms (firm_id integer primary key, firm_name text);
create table kb_paymentTypes (paymentType_id integer primary key, paymentType_name text, paymentType_type text, paymentType_opening_balance double, paymentType_opening_date text);
`

type Txn = {
  id: number; party: number | null; type: number; date: string; cash?: number; balance?: number; prefixId?: number; ref?: string
  discAmt?: number; discPct?: number; taxId?: number; taxAmt?: number; taxPct?: number; ac1?: number; ac2?: number; round?: number
  status?: number; returnRef?: string; place?: string; desc?: string; category?: number; due?: string; payStatus?: number; ref2?: string
}
type Line = { txn: number; item: number | null; qty: number; price: number; total: number; tax?: number; taxId?: number | null; discAmt?: number; discPct?: number; unit?: number }

const txns: Txn[] = [
  // Sales. S1: 2 x 50 + 18% = 118. S2: 3 x 10 less 10% = 27, Shipping 5 -> 32. S3: 4 x 100 = 400 less document discount 40 -> 360.
  // S4: 1 x 200 + document-level GST 36 -> 236. S5: 99.60 with round-off 0.40 -> 100. S6 (type 65): cancelled, 50.
  { id: 1, party: 1, type: 1, date: '2026-04-02', balance: 118, prefixId: 2, ref: '1', payStatus: 3 },
  { id: 2, party: 1, type: 1, date: '2026-04-03', balance: 32, prefixId: 2, ref: '2', ac1: 5, place: 'Tamil Nadu', payStatus: 1 },
  { id: 3, party: 3, type: 1, date: '2026-04-10', cash: 100, balance: 260, prefixId: 2, ref: '3', discAmt: 40, discPct: 10, desc: 'Test note', payStatus: 2 },
  { id: 4, party: 4, type: 1, date: '2026-05-01', balance: 236, prefixId: 2, ref: '4', taxId: 2, taxAmt: 36, taxPct: 18, payStatus: 1 },
  { id: 5, party: 1, type: 1, date: '2026-05-02', balance: 100, prefixId: 2, ref: '5', round: 0.4, payStatus: 2 },
  { id: 6, party: 1, type: 65, date: '2026-05-03', balance: 50, prefixId: 2, ref: '6' },
  // Purchases. P1: 100 + 18 = 118 (no bill number). P2: 500 + Packaging 10 = 510. P3: 240, same day as sale S3 but a higher id.
  { id: 10, party: 2, type: 2, date: '2026-04-05', balance: 118, payStatus: 2 },
  { id: 11, party: 3, type: 2, date: '2026-04-06', balance: 510, ref: 'B-77', ac2: 10, payStatus: 2 },
  { id: 12, party: 3, type: 2, date: '2026-04-10', cash: 100, balance: 140, payStatus: 2 }, // 100 paid at purchase
  // Notes. CN1 50 (names the first invoice), CN2 amount-only 30; DN1 20, DN2 amount-only 15.
  { id: 20, party: 1, type: 21, date: '2026-05-05', balance: 50, prefixId: 9, ref: '1', returnRef: 'INV-1011' },
  { id: 21, party: 1, type: 21, date: '2026-05-06', balance: 30, prefixId: 9, ref: '2' },
  { id: 22, party: 2, type: 23, date: '2026-05-06', balance: 20 },
  { id: 23, party: 3, type: 23, date: '2026-05-07', balance: 15 },
  // Estimate with document-level GST 27 -> 177, open proforma 100, closed sale order 50, challan 50 billed by S4.
  { id: 30, party: 4, type: 27, date: '2026-04-20', balance: 177, prefixId: 3, ref: '1', status: 4, taxId: 2, taxAmt: 27, taxPct: 18, due: '2026-05-20' },
  { id: 31, party: 4, type: 83, date: '2026-04-21', balance: 100, prefixId: 4, ref: '2', status: 2 },
  { id: 32, party: 1, type: 24, date: '2026-04-22', balance: 50, prefixId: 7, ref: '1', status: 4 },
  { id: 33, party: 4, type: 30, date: '2026-04-23', balance: 50, prefixId: 5, ref: '1', status: 4 },
  // Openings at the start of the year, payments, expenses.
  { id: 50, party: 1, type: 5, date: '2026-04-01', balance: 500 },
  { id: 51, party: 2, type: 6, date: '2026-04-01', balance: 300 },
  // Payment-in 40 (A, 200): 118 linked to sale 1, the other 82 unused. 43 (D, 300): linked to nothing, more than D owes.
  // 44 (C, 60): linked to sale 3. 47 (A, 40): linked to A's opening. Payment-out 41 (B, 100): unlinked. 45 (C, 600): 500 linked to purchase 11.
  // 46 (B, 50): linked to B's opening.
  { id: 40, party: 1, type: 3, date: '2026-04-30', cash: 200, prefixId: 6, ref: '1', desc: 'g pay' },
  { id: 41, party: 2, type: 4, date: '2026-05-02', cash: 100 },
  { id: 43, party: 4, type: 3, date: '2026-05-04', cash: 300, prefixId: 6, ref: '2' },
  { id: 44, party: 3, type: 3, date: '2026-05-05', cash: 60, prefixId: 6, ref: '3', ref2: 'NEFT 1' },
  { id: 45, party: 3, type: 4, date: '2026-05-08', cash: 600 },
  { id: 46, party: 2, type: 4, date: '2026-05-09', cash: 50 },
  { id: 47, party: 1, type: 3, date: '2026-05-10', cash: 40, prefixId: 6, ref: '4' },
  // Expenses: 80 and 20 in the first category (the 80 has a service line), 15 in the second.
  { id: 42, party: null, type: 7, date: '2026-05-03', cash: 80, category: 9 },
  { id: 48, party: null, type: 7, date: '2026-05-11', cash: 20, category: 9, desc: 'Tea' },
  { id: 49, party: null, type: 7, date: '2026-06-02', cash: 15, category: 10, desc: 'Courier' },
]
const lines: Line[] = [
  { txn: 1, item: 1, qty: 2, price: 50, tax: 18, taxId: 2, total: 118 },
  { txn: 2, item: 2, qty: 3, price: 10, discAmt: 3, discPct: 10, total: 27 },
  { txn: 3, item: 3, qty: 4, price: 100, total: 400 },
  { txn: 4, item: 1, qty: 1, price: 200, total: 200 },
  { txn: 5, item: 4, qty: 1, price: 99.6, total: 99.6 },
  { txn: 6, item: 1, qty: 1, price: 50, total: 50 },
  { txn: 10, item: 2, qty: 10, price: 10, tax: 18, taxId: 2, total: 118 },
  { txn: 11, item: 1, qty: 20, price: 25, total: 500 },
  { txn: 12, item: 3, qty: 4, price: 65, discAmt: 20, total: 240 }, // a 20 discount typed as an amount
  { txn: 20, item: 1, qty: 1, price: 50, total: 50 },
  { txn: 22, item: 2, qty: 2, price: 10, total: 20 },
  { txn: 30, item: 1, qty: 3, price: 50, total: 150 },
  { txn: 31, item: 4, qty: 1, price: 100, total: 100 },
  { txn: 32, item: 1, qty: 1, price: 50, total: 50 },
  { txn: 33, item: 1, qty: 1, price: 50, total: 50 },
  { txn: 42, item: 5, qty: 1, price: 80, total: 80 },
]

export const HISTORY_EXPECTED = {
  /** Party balances (Vyapar's signed `kb_names.amount`; positive = receivable): opening + sales - purchases - payments in + payments out - credit notes + debit notes. */
  partyBalances: { 'Party A': '430.00', 'Party B': '-248.00', 'Party C': '165.00', 'Party D': '-64.00' } as Record<string, string>,
  /** Vyapar's closing stock value (sum of item_stock_value). */
  stockValue: '620.00',
  expenses: { count: 3, total: '115.00' },

  liveSales: '846.00', cancelledSales: '50.00', purchases: '868.00', creditNotes: '80.00', debitNotes: '35.00',
  /** Stock quantity per item name at the end of the replay (also stored as item_stock_quantity). */
  stock: { 'Item X': '18', 'Item Y': '5', 'Item Z': '0', 'Item W': '6' } as Record<string, string>,
}

export async function makeHistoryVypBytes(o: { userVersion?: number } = {}): Promise<Uint8Array> {
  const SQL = await initSqlJs({ wasmBinary: readFileSync('node_modules/sql.js/dist/sql-wasm.wasm') as unknown as ArrayBuffer })
  const db = new SQL.Database()
  db.run(SCHEMA)
  db.run(`insert into kb_names (name_id, full_name, phone_number, amount, name_gstin_number, name_state, name_is_active, name_type, name_expense_type) values
    (1, 'Party A', '9876543210', 430, '', 'Tamil Nadu', 1, 1, null),
    (2, 'Party B', '', -248, '', '', 1, 1, null),
    (3, 'Party C', '', 165, '', '', 1, 1, null),
    (4, 'Party D', '', -64, '', 'Tamil Nadu', 1, 1, null),
    (9, 'Category 1', '', 0, '', '', 1, 2, 'x'),
    (10, 'Category 2', '', 0, '', '', 1, 2, 'x')`)
  db.run("insert into kb_tax_code values (1, 'GST@0%', 0), (2, 'GST@18%', 18), (3, 'IGST@18%', 18)")
  db.run("insert into kb_item_units values (1, 'Pcs'), (2, 'Kg')")
  db.run(`insert into kb_items (item_id, item_name, item_sale_unit_price, item_purchase_unit_price, item_stock_quantity, item_stock_value, item_hsn_sac_code, item_tax_id, base_unit_id, item_type) values
    (1, 'Item X', 50, 25, 18, 450, '8536', 2, 1, 1), (2, 'Item Y', 10, 10, 5, 50, '', null, 1, 1),
    (3, 'Item Z', 100, 60, 0, 0, '', null, 1, 1), (4, 'Item W', 99.6, 20, 6, 120, '', null, 2, 1), (5, 'Service S', 80, 0, 0, 0, '', null, 1, 2)`)
  db.run("insert into kb_firms values (1, 'Test Firm')")
  db.run("insert into kb_paymentTypes values (1, 'Cash', 'CASH', 100.5, '2026-04-01 00:00:00'), (2, 'Cheques', 'CHEQUE', 0, '2026-04-01 00:00:00')")
  db.run("insert into kb_prefix values (2, 1, 1, 'INV-101', 1), (3, 1, 27, 'EST-101', 1), (4, 1, 83, 'PRO-101', 1), (5, 1, 30, 'DC-101', 1), (6, 1, 3, 'PAY-101', 1), (7, 1, 24, 'SO-101', 1), (9, 1, 21, 'SR-101', 1)")
  const ins = db.prepare(`insert into kb_transactions (txn_id, txn_name_id, txn_type, txn_date, txn_cash_amount, txn_balance_amount, txn_prefix_id, txn_ref_number_char, txn_discount_amount, txn_discount_percent,
    txn_tax_id, txn_tax_amount, txn_tax_percent, txn_ac1_amount, txn_ac2_amount, txn_round_off_amount, txn_status, txn_return_ref_number, txn_place_of_supply, txn_description, txn_category_id, txn_due_date, txn_payment_status, txn_payment_reference)
    values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  for (const t of txns) {
    ins.run([t.id, t.party, t.type, `${t.date} 00:00:00`, t.cash ?? 0, t.balance ?? 0, t.prefixId ?? null, t.ref ?? '', t.discAmt ?? 0, t.discPct ?? 0, t.taxId ?? null, t.taxAmt ?? 0, t.taxPct ?? 0,
      t.ac1 ?? 0, t.ac2 ?? 0, t.round ?? 0, t.status ?? 1, t.returnRef ?? '', t.place ?? '', t.desc ?? '', t.category ?? null, t.due ? `${t.due} 00:00:00` : `${t.date} 00:00:00`, t.payStatus ?? 1, t.ref2 ?? ''])
  }
  ins.free()
  const li = db.prepare('insert into kb_lineitems (lineitem_txn_id, item_id, quantity, priceperunit, total_amount, lineitem_tax_amount, lineitem_tax_id, lineitem_discount_amount, lineitem_discount_percent, lineitem_unit_id) values (?,?,?,?,?,?,?,?,?,?)')
  for (const l of lines) li.run([l.txn, l.item, l.qty, l.price, l.total, l.tax ?? 0, l.taxId ?? null, l.discAmt ?? 0, l.discPct ?? 0, l.unit ?? null])
  li.free()
  // Links: payment 40 settles 118 of sale 1; sale order 32 and challan 33 were billed by sales 1 and 4; estimate 30 became sale 4.
  // Others: 44 to sale 3 (60), 45 to purchase 11 (500), 46 and 47 to a party opening, credit note 20 to sale 5 (25), credit note 21 to an
  // opening (10), debit note 22 to purchase 10 (20), and one purchase-to-sale netting link (reversed order) that cannot be imported.
  db.run(`insert into kb_txn_links (txn_links_txn_1_id, txn_links_txn_2_id, txn_links_amount, txn_links_txn_1_type, txn_links_txn_2_type) values
    (40, 1, 118, 3, 1), (3, 44, 60, 1, 3), (45, 11, 500, 4, 2), (46, 51, 50, 4, 6), (47, 50, 40, 3, 5), (20, 5, 25, 21, 1), (21, 50, 10, 21, 5),
    (22, 10, 20, 23, 2), (12, 3, 40, 2, 1)`)
  db.run("insert into txn_payment_mapping (payment_id, txn_id, amount) values (1, 40, 200), (1, 1, 0)")
  db.run("insert into kb_linked_transactions (txn_source_id, txn_destination_id) values (32, 1), (33, 4), (30, 4)")
  // Opening stock 5 of item W at 20; a zero row; adjustments +2 and -1 (no price) and +1 at 30.
  db.run(`insert into kb_item_adjustments (item_adj_item_id, item_adj_type, item_adj_quantity, item_adj_date, item_adj_atprice) values
    (4, 10, 5, '2026-04-01 00:00:00', 20), (1, 10, 0, '2026-04-01 00:00:00', 0),
    (4, 11, 2, '2026-04-15 00:00:00', 0), (4, 12, 1, '2026-04-20 00:00:00', 0), (4, 11, 1, '2026-04-16 00:00:00', 30)`)
  db.run("insert into kb_cash_adjustments (cash_adj_type, cash_adj_amount, cash_adj_date, cash_adj_description) values (19, 1000, '2026-05-10 00:00:00', ''), (20, 200, '2026-05-11 00:00:00', 'Withdrawn')")
  // Loan 1 (5000, 10%, 12 months): taken, an EMI of 400 + 50 interest, a processing fee of 100, an increase of 300. Loan 2: taken 1000 and repaid in full.
  db.run("insert into loan_accounts values (1, 'Loan 1', 'Test Lender', 5000, '2026-04-01 00:00:00', 10, 12), (2, 'Loan 2', 'Other Lender', 1000, '2026-04-10 00:00:00', 0, 0)")
  db.run(`insert into loan_transactions (loan_account_id, loan_txn_type, principal_amount, interest_amount, txn_date) values
    (1, 40, 5000, 0, '2026-04-01 00:00:00'), (1, 41, 100, 0, '2026-04-01 00:00:00'), (1, 43, 400, 50, '2026-06-01 00:00:00'), (1, 42, 300, 0, '2026-07-01 00:00:00'),
    (2, 40, 1000, 0, '2026-04-10 00:00:00'), (2, 43, 1000, 0, '2026-05-10 00:00:00')`)
  db.run(`PRAGMA user_version = ${o.userVersion ?? 110}`)
  const bytes = db.export()
  db.close()
  return bytes
}

export async function makeHistoryVyb(o: { userVersion?: number } = {}): Promise<Uint8Array> {
  return zipSync({ 'Test_Firm_2026-2027.vyp': await makeHistoryVypBytes(o) })
}
