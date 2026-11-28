import * as XLSX from 'xlsx'
import { partySchema, type PartyInput } from './schemas/party'
import { fieldErrorsFrom } from './action-result'
import { GST_STATES } from './states'
import type { SkippedRow } from './item-import'

export const MAX_PARTY_IMPORT_ROWS = 2000

type Field = 'name' | 'type' | 'phone' | 'email' | 'gstin' | 'state' | 'address' | 'openingBalance' | 'priceLevel' | 'creditLimit'

export const PARTY_IMPORT_HEADERS: Record<Field, string> = {
  name: 'Party Name',
  type: 'Type',
  phone: 'Phone',
  email: 'Email',
  gstin: 'GSTIN',
  state: 'State',
  address: 'Address',
  openingBalance: 'Opening Balance',
  priceLevel: 'Price Level',
  creditLimit: 'Credit Limit',
}

const ALIASES: Record<string, Field> = {
  partyname: 'name', name: 'name', party: 'name', customer: 'name', customername: 'name', suppliername: 'name',
  type: 'type', partytype: 'type',
  phone: 'phone', mobile: 'phone', phoneno: 'phone', contact: 'phone', mobileno: 'phone',
  email: 'email', emailid: 'email',
  gstin: 'gstin', gstno: 'gstin', gstnumber: 'gstin',
  state: 'state', statecode: 'state',
  address: 'address', billingaddress: 'address',
  openingbalance: 'openingBalance', balance: 'openingBalance', opening: 'openingBalance',
  pricelevel: 'priceLevel', pricetype: 'priceLevel',
  creditlimit: 'creditLimit', limit: 'creditLimit',
}

const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')
const cell = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim())

export function buildPartyTemplate(): Buffer {
  const headers = Object.values(PARTY_IMPORT_HEADERS)
  const ws = XLSX.utils.aoa_to_sheet([headers])
  ws['!cols'] = headers.map((h) => ({ wch: Math.max(h.length + 2, 14) }))
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Parties')
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer
}

/** A state written as a code ("33" or "33-Tamil Nadu") or a name ("Tamil Nadu"); '' when unknown. */
function stateCode(v: string): string {
  if (!v) return ''
  const byCode = v.match(/^\d{1,2}/)?.[0]?.padStart(2, '0')
  if (byCode && GST_STATES.some((s) => s.code === byCode)) return byCode
  const n = norm(v.replace(/^\d+\s*-?\s*/, ''))
  return GST_STATES.find((s) => norm(s.name) === n)?.code ?? ''
}

/** Parse the first sheet of an .xlsx/.xls/.csv file into validated parties. Throws a user-facing Error if the file is unusable. */
export function parsePartySheet(data: ArrayBuffer | Buffer): { parties: { row: number; data: PartyInput }[]; skipped: SkippedRow[] } {
  let rows: unknown[][]
  try {
    const wb = XLSX.read(data, { type: 'buffer' })
    rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: '' }) as unknown[][]
  } catch {
    throw new Error('Could not read that file. Upload an .xlsx, .xls or .csv file.')
  }

  let headerIdx = -1
  let columns: (Field | undefined)[] = []
  for (let i = 0; i < Math.min(rows.length, 10); i++) {
    const mapped = rows[i].map((h) => ALIASES[norm(h)])
    if (mapped.includes('name')) { headerIdx = i; columns = mapped; break }
  }
  if (headerIdx === -1) throw new Error('Could not find a "Party Name" column. Use the template for the expected columns.')

  const body = rows.slice(headerIdx + 1)
  if (body.length > MAX_PARTY_IMPORT_ROWS) {
    throw new Error(`Too many rows (${body.length}). Import at most ${MAX_PARTY_IMPORT_ROWS} parties at a time.`)
  }

  const parties: { row: number; data: PartyInput }[] = []
  const skipped: SkippedRow[] = []
  body.forEach((r, i) => {
    const row = headerIdx + 2 + i
    const raw: Partial<Record<Field, string>> = {}
    columns.forEach((field, c) => { if (field && raw[field] === undefined) raw[field] = cell(r[c]) })
    if (Object.values(raw).every((v) => v === '')) return

    const name = raw.name ?? ''
    const t = norm(raw.type)
    const type = t.startsWith('sup') || t.startsWith('ven') ? 'SUPPLIER' : t === 'both' ? 'BOTH' : 'CUSTOMER'
    const level = norm(raw.priceLevel).startsWith('whole') ? 'WHOLESALE' : 'RETAIL'
    const parsed = partySchema.safeParse({
      type,
      name,
      phone: (raw.phone ?? '').replace(/\.0+$/, ''),
      email: raw.email ?? '',
      gstin: raw.gstin ?? '',
      stateCode: stateCode(raw.state ?? '') || (raw.gstin && raw.gstin.length >= 2 ? raw.gstin.slice(0, 2) : ''),
      billingAddress: raw.address ?? '',
      openingBalance: raw.openingBalance ? raw.openingBalance.replace(/,/g, '') : '0',
      priceLevel: level,
      creditLimit: (raw.creditLimit ?? '').replace(/,/g, ''),
    })
    if (!parsed.success) {
      const labels: Record<string, string> = { name: 'Party Name', phone: 'Phone', email: 'Email', gstin: 'GSTIN', stateCode: 'State', openingBalance: 'Opening Balance', creditLimit: 'Credit Limit', billingAddress: 'Address' }
      const reason = Object.entries(fieldErrorsFrom(parsed.error)).map(([f, m]) => `${labels[f] ?? f}: ${m}`).join('; ')
      skipped.push({ row, name, reason })
      return
    }
    parties.push({ row, data: parsed.data })
  })
  return { parties, skipped }
}
