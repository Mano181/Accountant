import { prisma } from './db'
import { stateLabel } from './states'
import Decimal from 'decimal.js'

export const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/

export interface Gstr1Row {
  section: 'B2B' | 'B2CS'  // B2B = registered (has GSTIN), B2CS = unregistered/walk-in
  recipientGstin: string
  recipientName: string
  invoiceNumber: string
  invoiceDate: string
  invoiceValue: string
  placeOfSupply: string
  ratePct: string
  taxableValue: string
  cgst: string
  sgst: string
  igst: string
}

export async function gstr1Rows(businessId: string, month: string): Promise<Gstr1Row[]> {
  const [year, mon] = month.split('-').map(Number)
  const start = new Date(Date.UTC(year, mon - 1, 1))
  const end = new Date(Date.UTC(year, mon, 1))

  const invoices = await prisma.invoice.findMany({
    where: {
      businessId,
      isGst: true,
      status: { not: 'CANCELLED' },
      date: { gte: start, lt: end },
    },
    include: {
      party: { select: { name: true, gstin: true } },
      lines: true,
    },
    orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
  })

  const rows: Gstr1Row[] = []

  for (const inv of invoices) {
    // Group lines by GST rate
    const rateMap = new Map<number, { taxableValue: Decimal; cgst: Decimal; sgst: Decimal; igst: Decimal }>()
    for (const line of inv.lines) {
      const rate = Number(line.gstRatePct)
      const existing = rateMap.get(rate) ?? {
        taxableValue: new Decimal(0),
        cgst: new Decimal(0),
        sgst: new Decimal(0),
        igst: new Decimal(0),
      }
      rateMap.set(rate, {
        taxableValue: existing.taxableValue.plus(line.taxableValue),
        cgst: existing.cgst.plus(line.cgstAmt),
        sgst: existing.sgst.plus(line.sgstAmt),
        igst: existing.igst.plus(line.igstAmt),
      })
    }

    // Sort by rate ascending
    const sortedRates = Array.from(rateMap.entries()).sort((a, b) => a[0] - b[0])

    const d = inv.date
    const day = String(d.getUTCDate()).padStart(2, '0')
    const mth = String(d.getUTCMonth() + 1).padStart(2, '0')
    const yr = d.getUTCFullYear()
    const invoiceDate = `${day}-${mth}-${yr}`

    const gstin = inv.party?.gstin ?? ''
    const section: 'B2B' | 'B2CS' = gstin.length === 15 ? 'B2B' : 'B2CS'

    for (const [rate, totals] of sortedRates) {
      rows.push({
        section,
        recipientGstin: gstin,
        recipientName: inv.party?.name ?? 'Walk-in Customer',
        invoiceNumber: inv.number,
        invoiceDate,
        invoiceValue: new Decimal(inv.total).toFixed(2),
        placeOfSupply: stateLabel(inv.placeOfSupplyState),
        ratePct: String(rate),
        taxableValue: totals.taxableValue.toFixed(2),
        cgst: totals.cgst.toFixed(2),
        sgst: totals.sgst.toFixed(2),
        igst: totals.igst.toFixed(2),
      })
    }
  }

  return rows
}

const B2B_HEADERS = [
  'GSTIN/UIN of Recipient',
  'Receiver Name',
  'Invoice Number',
  'Invoice Date',
  'Invoice Value',
  'Place Of Supply',
  'Rate',
  'Taxable Value',
  'CGST',
  'SGST',
  'IGST',
]

// B2CS omits GSTIN (no registered recipient)
const B2CS_HEADERS = [
  'Receiver Name',
  'Invoice Number',
  'Invoice Date',
  'Invoice Value',
  'Place Of Supply',
  'Rate',
  'Taxable Value',
  'CGST',
  'SGST',
  'IGST',
]

function csvCell(value: string): string {
  // CSV-injection defence: prepend ' if starts with dangerous chars
  const injectionChars = /^[=+\-@\t\r]/
  let v = value
  if (injectionChars.test(v)) {
    v = `'${v}`
  }
  // Quote cells containing special chars
  if (/[",\r\n]/.test(v)) {
    v = `"${v.replace(/"/g, '""')}"`
  }
  return v
}

export function gstr1Csv(rows: Gstr1Row[]): string {
  const b2bRows = rows.filter((r) => r.section === 'B2B')
  const b2csRows = rows.filter((r) => r.section === 'B2CS')

  const lines: string[] = []

  // B2B section
  lines.push('Section: B2B (Registered Recipients)')
  lines.push(B2B_HEADERS.map(csvCell).join(','))
  for (const row of b2bRows) {
    const cells = [
      row.recipientGstin,
      row.recipientName,
      row.invoiceNumber,
      row.invoiceDate,
      row.invoiceValue,
      row.placeOfSupply,
      row.ratePct,
      row.taxableValue,
      row.cgst,
      row.sgst,
      row.igst,
    ]
    lines.push(cells.map(csvCell).join(','))
  }

  // B2CS section (unregistered / walk-in)
  if (b2csRows.length > 0) {
    lines.push('')
    lines.push('Section: B2CS (Unregistered / Walk-in Recipients)')
    lines.push(B2CS_HEADERS.map(csvCell).join(','))
    for (const row of b2csRows) {
      const cells = [
        row.recipientName,
        row.invoiceNumber,
        row.invoiceDate,
        row.invoiceValue,
        row.placeOfSupply,
        row.ratePct,
        row.taxableValue,
        row.cgst,
        row.sgst,
        row.igst,
      ]
      lines.push(cells.map(csvCell).join(','))
    }
  }

  return lines.join('\r\n') + '\r\n'
}
