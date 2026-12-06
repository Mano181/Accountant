import { zipSync } from 'fflate'
import initSqlJs from 'sql.js'
import { readFileSync } from 'node:fs'
import { gstinCheckChar } from '@/lib/states'

/** A tiny synthetic Vyapar database (same table and column names as the real one, fake rows). */
const first14 = '33ABCDE1234F1Z'
export const FIXTURE_GSTIN = first14 + gstinCheckChar(first14)

const SCHEMA = `
create table kb_names (name_id integer primary key, full_name text, phone_number text, email text, amount double, address text, name_type integer default 1, name_gstin_number text default '', name_state text default '', credit_limit integer, credit_limit_enabled integer default 0, name_is_active integer default 1, pincode text default '', name_expense_type text);
create table kb_items (item_id integer primary key, item_name text, item_sale_unit_price double, item_purchase_unit_price double, item_stock_quantity double default 0, item_stock_value double default 0, item_min_stock_quantity double default 0, item_hsn_sac_code text default '', item_tax_id integer, item_tax_type integer default 2, item_tax_type_purchase integer default 2, item_wholesale_price double, item_tax_type_wholesale_price integer default 2, base_unit_id integer, category_id integer, item_is_active integer default 1, item_type integer default 1);
create table kb_tax_code (tax_code_id integer primary key, tax_code_name text, tax_rate double);
create table kb_item_units (unit_id integer primary key, unit_short_name text);
create table kb_item_categories (item_category_id integer primary key, item_category_name text);
create table kb_item_categories_mapping (id integer primary key, item_id integer, category_id integer);
create table kb_transactions (txn_id integer primary key, txn_name_id integer, txn_type integer, txn_date text, txn_date_modified text);
create table kb_firms (firm_id integer primary key, firm_name text);
create table kb_paymentTypes (paymentType_id integer primary key, paymentType_name text, paymentType_type text, paymentType_opening_balance double);
create table loan_accounts (loan_account_id integer primary key, loan_account_name text, opening_bal double);
`

export interface FixtureOptions { userVersion?: number; dropTable?: string }

export async function makeVypBytes(o: FixtureOptions = {}): Promise<Uint8Array> {
  const SQL = await initSqlJs({ wasmBinary: readFileSync('node_modules/sql.js/dist/sql-wasm.wasm') as unknown as ArrayBuffer })
  const db = new SQL.Database()
  db.run(SCHEMA)
  db.run(`insert into kb_names (name_id, full_name, phone_number, amount, name_gstin_number, name_state, credit_limit, credit_limit_enabled, name_is_active, name_type, name_expense_type, address, pincode) values
    (1, 'Party A', '9876543210', 1000, '${FIXTURE_GSTIN}', 'Tamil Nadu', 5000, 1, 1, 1, null, '1 Test Street', '600001'),
    (2, 'Party B', '', -2000, '', '', null, 0, 1, 1, null, '', ''),
    (3, 'Party C', '9123456780', 300, '', 'Puducherry', null, 0, 1, 1, null, '', ''),
    (4, 'Party D', '', 50, '', '', null, 0, 0, 1, null, '', ''),
    (5, 'Category 1', '', 0, '', '', null, 0, 1, 2, 'x', '', ''),
    (6, 'Party E', '', 0, '', 'Tamil Nadu', null, 0, 1, 1, null, '', ''),
    (7, 'Party F', '', -150, '', '', null, 0, 1, 1, null, '', '')`)
  db.run(`insert into kb_transactions values (1, 1, 1, '2026-04-01 00:00:00', '2026-07-01 10:00:00'), (2, 2, 2, '2026-04-05 00:00:00', '2026-04-05 10:00:00'),
    (3, 3, 1, '2026-05-01 00:00:00', '2026-05-01 10:00:00'), (4, 3, 2, '2026-05-02 00:00:00', '2026-05-02 10:00:00'),
    (5, 7, 3, '2026-06-01 00:00:00', '2026-06-01 10:00:00'), (6, 7, 4, '2026-06-30 00:00:00', '2026-06-30 10:00:00')`)
  db.run("insert into kb_tax_code values (1, 'GST@0%', 0), (2, 'GST@18%', 18), (3, 'SGST@9%', 9)")
  db.run("insert into kb_item_units values (1, 'Pcs'), (2, 'Kg'), (3, 'Coil')")
  db.run("insert into kb_item_categories values (1, 'Cat 1'), (2, 'Cat 2')")
  db.run("insert into kb_item_categories_mapping values (1, 1, 1), (2, 1, 2)")
  db.run(`insert into kb_items (item_id, item_name, item_sale_unit_price, item_purchase_unit_price, item_stock_quantity, item_stock_value, item_min_stock_quantity, item_hsn_sac_code, item_tax_id, item_tax_type, item_tax_type_purchase, item_wholesale_price, base_unit_id, item_is_active, item_type) values
    (1, 'Item X', 50, 25, 10, 200, 3, '8536', 2, 2, 2, 45, 1, 1, 1),
    (2, 'Item Y', 10, 10, -2, 0, 0, '', null, 2, 2, null, 1, 1, 1),
    (3, 'Item Z', 5, 0, 5, 0, 0, '', null, 2, 2, null, 1, 1, 1),
    (4, 'Item W', 236, 118, 4, 0, 0, '', 3, 1, 1, null, 1, 1, 1),
    (5, 'Item V', 7, 0, 0, 0, 0, '', null, 2, 2, null, 2, 1, 1),
    (6, 'Item U', 9, 0, 2, 20, 0, '', null, 2, 2, null, 3, 1, 1),
    (7, 'Service S', 100, 0, 0, 0, 0, '', null, 2, 2, null, 1, 1, 2),
    (8, 'Item I', 1, 0, 0, 0, 0, '', null, 2, 2, null, 1, 0, 1)`)
  db.run("insert into kb_firms values (1, 'Test Firm')")
  db.run("insert into kb_paymentTypes values (1, 'Cash', 'CASH', 100.5), (2, 'Test Bank', 'BANK', 2000), (3, 'Cheques', 'CHEQUE', 0)")
  db.run("insert into loan_accounts values (1, 'Loan 1', 5000)")
  if (o.dropTable) db.run(`drop table ${o.dropTable}`)
  db.run(`PRAGMA user_version = ${o.userVersion ?? 110}`)
  const bytes = db.export()
  db.close()
  return bytes
}

export async function makeVyb(o: FixtureOptions = {}, name = 'Test_Firm_2026-2027.vyp'): Promise<Uint8Array> {
  return zipSync({ [name]: await makeVypBytes(o) })
}
