import * as XLSX from 'xlsx'
import { itemSchema, type ItemInput } from './schemas/item'
import { fieldErrorsFrom } from './action-result'

export const MAX_IMPORT_ROWS = 2000
export const MAX_IMPORT_BYTES = 1024 * 1024 // Server Actions reject bodies over 1 MB anyway

export interface SkippedRow {
  /** 1-based spreadsheet row number, so it matches what the user sees in Excel. */
  row: number
  name: string
  reason: string
}

export type ImportState =
  | { status: 'idle' }
  | { status: 'error'; message: string }
  | { status: 'done'; created: number; skipped: SkippedRow[] }

type Field =
  | 'name' | 'hsnCode' | 'barcode' | 'unit' | 'salePrice' | 'wholesalePrice' | 'category'
  | 'purchasePrice' | 'gstRatePct' | 'openingStock' | 'lowStockAt'

/** Template column headers, in order. */
export const IMPORT_HEADERS: Record<Field, string> = {
  name: 'Item Name',
  hsnCode: 'HSN/SAC',
  barcode: 'Barcode',
  unit: 'Unit',
  salePrice: 'Sale Price',
  wholesalePrice: 'Wholesale Price',
  category: 'Category',
  purchasePrice: 'Purchase Price',
  gstRatePct: 'GST %',
  openingStock: 'Opening Stock',
  lowStockAt: 'Low Stock Alert',
}

// Normalised header (lowercase, letters and digits only) → field.
const ALIASES: Record<string, Field> = {
  itemname: 'name', name: 'name', item: 'name',
  hsnsac: 'hsnCode', hsn: 'hsnCode', sac: 'hsnCode', hsncode: 'hsnCode',
  barcode: 'barcode', sku: 'barcode', itemcode: 'barcode',
  unit: 'unit', uom: 'unit',
  saleprice: 'salePrice', sellingprice: 'salePrice', price: 'salePrice', rate: 'salePrice',
  wholesaleprice: 'wholesalePrice', wholesale: 'wholesalePrice',
  category: 'category', group: 'category', itemgroup: 'category',
  purchaseprice: 'purchasePrice', costprice: 'purchasePrice', cost: 'purchasePrice',
  gst: 'gstRatePct', gstrate: 'gstRatePct', gstpct: 'gstRatePct', gstratepct: 'gstRatePct',
  openingstock: 'openingStock', openingquantity: 'openingStock', stock: 'openingStock', quantity: 'openingStock',
  itemstockquantity: 'openingStock', stockquantity: 'openingStock', currentstock: 'openingStock',
  lowstockalert: 'lowStockAt', lowstockat: 'lowStockAt', minstock: 'lowStockAt', reorderlevel: 'lowStockAt',
}

const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')

function cell(v: unknown): string {
  if (v === null || v === undefined) return ''
  return String(v).trim()
}

export function buildTemplate(): Buffer {
  const ws = XLSX.utils.aoa_to_sheet([Object.values(IMPORT_HEADERS)])
  ws['!cols'] = Object.values(IMPORT_HEADERS).map((h) => ({ wch: Math.max(h.length + 2, 14) }))
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Items')
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer
}

/**
 * Parse the first sheet of an .xlsx/.xls/.csv file into validated items.
 * Throws an Error with a user-facing message if the file can't be used at all;
 * bad individual rows are returned in `skipped`.
 */
export function parseItemSheet(data: ArrayBuffer | Buffer): {
  items: { row: number; data: ItemInput }[]
  skipped: SkippedRow[]
} {
  let rows: unknown[][]
  try {
    const wb = XLSX.read(data, { type: 'buffer' })
    const sheet = wb.Sheets[wb.SheetNames[0]]
    rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: '' }) as unknown[][]
  } catch {
    throw new Error('Could not read that file. Upload an .xlsx, .xls or .csv file.')
  }

  // The header may sit under a few title rows (as in Vyapar exports).
  let headerIdx = -1
  let columns: (Field | undefined)[] = []
  for (let i = 0; i < Math.min(rows.length, 10); i++) {
    const mapped = rows[i].map((h) => ALIASES[norm(h)])
    if (mapped.includes('name')) {
      headerIdx = i
      columns = mapped
      break
    }
  }
  if (headerIdx === -1) {
    throw new Error('Could not find an "Item Name" column. Use the template for the expected columns.')
  }
  if (!columns.includes('salePrice')) {
    throw new Error('Could not find a "Sale Price" column. Use the template for the expected columns.')
  }

  const body = rows.slice(headerIdx + 1)
  if (body.length > MAX_IMPORT_ROWS) {
    throw new Error(`Too many rows (${body.length}). Import at most ${MAX_IMPORT_ROWS} items at a time.`)
  }

  const items: { row: number; data: ItemInput }[] = []
  const skipped: SkippedRow[] = []

  body.forEach((r, i) => {
    const row = headerIdx + 2 + i
    const raw: Partial<Record<Field, string>> = {}
    columns.forEach((field, c) => {
      if (field && raw[field] === undefined) raw[field] = cell(r[c])
    })
    if (Object.values(raw).every((v) => v === '')) return // blank row

    const name = raw.name ?? ''
    if (raw.salePrice === '' || raw.salePrice === undefined) {
      skipped.push({ row, name, reason: 'Sale Price is required' })
      return
    }

    const parsed = itemSchema.safeParse({
      name,
      hsnCode: raw.hsnCode ?? '',
      barcode: raw.barcode ?? '',
      unit: raw.unit ? raw.unit.toUpperCase() : undefined,
      salePrice: raw.salePrice,
      wholesalePrice: raw.wholesalePrice ?? '',
      category: raw.category ?? '',
      purchasePrice: raw.purchasePrice ?? '',
      gstRatePct: (raw.gstRatePct ?? '').replace(/%$/, ''),
      openingStock: raw.openingStock ?? '',
      lowStockAt: raw.lowStockAt ?? '',
    })
    if (!parsed.success) {
      const reason = Object.entries(fieldErrorsFrom(parsed.error))
        .map(([field, msg]) => `${IMPORT_HEADERS[field as Field] ?? field}: ${msg}`)
        .join('; ')
      skipped.push({ row, name, reason })
      return
    }
    items.push({ row, data: parsed.data })
  })

  return { items, skipped }
}
