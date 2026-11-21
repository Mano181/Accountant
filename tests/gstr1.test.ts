import 'dotenv/config'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'

const tenant = { businessId: '' }
vi.mock('@/lib/tenant', () => ({
  requireBusiness: async () => ({
    userId: 'test-user',
    business: { id: tenant.businessId },
  }),
}))

import { vi } from 'vitest'
const { prisma } = await import('@/lib/db')
const { gstr1Rows, gstr1Csv, MONTH_PATTERN } = await import('@/lib/gstr1')

let bizId: string
let otherBizId: string
let partyId: string

// Helper: create an invoice directly in the DB
async function createInvoice(data: {
  businessId: string
  partyId: string
  number: string
  isGst: boolean
  date: Date
  placeOfSupplyState: string
  isInterState: boolean
  lines: Array<{ gstRatePct: number; taxableValue: string; cgstAmt: string; sgstAmt: string; igstAmt: string; lineTotal: string }>
  total: string
}) {
  const inv = await prisma.invoice.create({
    data: {
      businessId: data.businessId,
      partyId: data.partyId,
      number: data.number,
      isGst: data.isGst,
      date: data.date,
      placeOfSupplyState: data.placeOfSupplyState,
      isInterState: data.isInterState,
      subTotal: data.total,
      discountAmt: '0',
      cgstAmt: data.lines.reduce((s, l) => s + Number(l.cgstAmt), 0).toFixed(2),
      sgstAmt: data.lines.reduce((s, l) => s + Number(l.sgstAmt), 0).toFixed(2),
      igstAmt: data.lines.reduce((s, l) => s + Number(l.igstAmt), 0).toFixed(2),
      roundOff: '0',
      total: data.total,
      amountPaid: '0',
      status: 'UNPAID',
    },
  })
  for (const line of data.lines) {
    await prisma.invoiceLine.create({
      data: {
        invoiceId: inv.id,
        description: 'Test item',
        qty: '1',
        unit: 'PCS',
        rate: line.taxableValue,
        discountPct: '0',
        gstRatePct: String(line.gstRatePct),
        taxableValue: line.taxableValue,
        cgstAmt: line.cgstAmt,
        sgstAmt: line.sgstAmt,
        igstAmt: line.igstAmt,
        lineTotal: line.lineTotal,
      },
    })
  }
  return inv
}

beforeAll(async () => {
  const biz = await prisma.business.create({
    data: { name: 'GSTR1 Test Biz', stateCode: '33', invoicePrefix: 'G1-', nonGstPrefix: 'G1B-' },
  })
  bizId = biz.id
  tenant.businessId = bizId

  const otherBiz = await prisma.business.create({
    data: { name: 'GSTR1 Other Biz', stateCode: '33', invoicePrefix: 'OG1-', nonGstPrefix: 'OG1B-' },
  })
  otherBizId = otherBiz.id

  const party = await prisma.party.create({
    data: { businessId: bizId, name: 'Test Customer', type: 'CUSTOMER', gstin: '33AAAAA0000A1Z5' },
  })
  partyId = party.id

  // Invoice in April 2024 with two lines at different rates (18% and 5%)
  await createInvoice({
    businessId: bizId,
    partyId,
    number: 'G1-1',
    isGst: true,
    date: new Date('2024-04-15'),
    placeOfSupplyState: '33',
    isInterState: false,
    lines: [
      { gstRatePct: 18, taxableValue: '1000', cgstAmt: '90', sgstAmt: '90', igstAmt: '0', lineTotal: '1180' },
      { gstRatePct: 5, taxableValue: '2000', cgstAmt: '50', sgstAmt: '50', igstAmt: '0', lineTotal: '2100' },
    ],
    total: '3280',
  })

  // Second invoice in April 2024 - same rate 18%, should produce separate row
  await createInvoice({
    businessId: bizId,
    partyId,
    number: 'G1-2',
    isGst: true,
    date: new Date('2024-04-20'),
    placeOfSupplyState: '33',
    isInterState: false,
    lines: [
      { gstRatePct: 18, taxableValue: '500', cgstAmt: '45', sgstAmt: '45', igstAmt: '0', lineTotal: '590' },
    ],
    total: '590',
  })

  // Non-GST invoice in April 2024 — should be excluded
  await createInvoice({
    businessId: bizId,
    partyId,
    number: 'G1B-1',
    isGst: false,
    date: new Date('2024-04-10'),
    placeOfSupplyState: '33',
    isInterState: false,
    lines: [
      { gstRatePct: 0, taxableValue: '500', cgstAmt: '0', sgstAmt: '0', igstAmt: '0', lineTotal: '500' },
    ],
    total: '500',
  })

  // Invoice in May 2024 — different month, should be excluded from April report
  await createInvoice({
    businessId: bizId,
    partyId,
    number: 'G1-3',
    isGst: true,
    date: new Date('2024-05-01'),
    placeOfSupplyState: '33',
    isInterState: false,
    lines: [
      { gstRatePct: 18, taxableValue: '300', cgstAmt: '27', sgstAmt: '27', igstAmt: '0', lineTotal: '354' },
    ],
    total: '354',
  })

  // Invoice for other business — should be excluded
  const otherParty = await prisma.party.create({
    data: { businessId: otherBizId, name: 'Other Customer', type: 'CUSTOMER' },
  })
  await createInvoice({
    businessId: otherBizId,
    partyId: otherParty.id,
    number: 'OG1-1',
    isGst: true,
    date: new Date('2024-04-05'),
    placeOfSupplyState: '33',
    isInterState: false,
    lines: [
      { gstRatePct: 18, taxableValue: '999', cgstAmt: '90', sgstAmt: '90', igstAmt: '0', lineTotal: '1179' },
    ],
    total: '1179',
  })
})

afterAll(async () => {
  await prisma.business.deleteMany({ where: { id: { in: [bizId, otherBizId] } } })
  await prisma.$disconnect()
})

describe('GSTR-1', () => {
  it('validates month pattern', () => {
    expect(MONTH_PATTERN.test('2024-04')).toBe(true)
    expect(MONTH_PATTERN.test('2024-4')).toBe(false)
    expect(MONTH_PATTERN.test('2024-13')).toBe(false)
    expect(MONTH_PATTERN.test('abcd-01')).toBe(false)
  })

  it('one row per invoice per rate, different rates kept separate', async () => {
    const rows = await gstr1Rows(bizId, '2024-04')
    // inv1 has 2 rates (18 and 5), inv2 has 1 rate (18) = 3 rows total
    expect(rows.length).toBe(3)
  })

  it('leaves out non-GST bills, other months and other businesses', async () => {
    const rows = await gstr1Rows(bizId, '2024-04')
    for (const row of rows) {
      expect(row.invoiceNumber).not.toBe('G1B-1')
      expect(row.invoiceNumber).not.toBe('G1-3')
      expect(row.invoiceNumber).not.toBe('OG1-1')
    }
  })

  it('reconciles taxable value with stored invoice totals', async () => {
    const rows = await gstr1Rows(bizId, '2024-04')
    const inv1Rows = rows.filter((r) => r.invoiceNumber === 'G1-1')
    const inv2Rows = rows.filter((r) => r.invoiceNumber === 'G1-2')

    // inv1: 1000 (18%) + 2000 (5%) = 3000 taxable
    const inv1Taxable = inv1Rows.reduce((s, r) => s + Number(r.taxableValue), 0)
    expect(inv1Taxable).toBe(3000)

    // inv2: 500 taxable
    const inv2Taxable = inv2Rows.reduce((s, r) => s + Number(r.taxableValue), 0)
    expect(inv2Taxable).toBe(500)
  })

  it('CSV has a B2B section header and correct structure', async () => {
    const rows = await gstr1Rows(bizId, '2024-04')
    const csv = gstr1Csv(rows)
    // All test invoices use a party with GSTIN, so all rows are B2B
    expect(csv).toContain('Section: B2B')
    expect(csv).toContain('GSTIN/UIN of Recipient')
    expect(csv).toContain('Invoice Number')
  })

  it('CSV ends with CRLF', async () => {
    const rows = await gstr1Rows(bizId, '2024-04')
    const csv = gstr1Csv(rows)
    expect(csv.endsWith('\r\n')).toBe(true)
  })

  it('CSV-injection defence: prefixes dangerous cells with single quote', () => {
    const dangerousRows: import('@/lib/gstr1').Gstr1Row[] = [{
      section: 'B2CS',
      recipientGstin: '',
      recipientName: '=HYPERLINK("x"), Traders',
      invoiceNumber: 'G1-1',
      invoiceDate: '15-04-2024',
      invoiceValue: '3280.00',
      placeOfSupply: 'Tamil Nadu',
      ratePct: '18',
      taxableValue: '1000.00',
      cgst: '90.00',
      sgst: '90.00',
      igst: '0.00',
    }]
    const csv = gstr1Csv(dangerousRows)
    expect(csv).toContain("'=HYPERLINK")
  })

  it('a month with no invoices yields just the B2B section header rows', async () => {
    const rows = await gstr1Rows(bizId, '2024-06')
    const csv = gstr1Csv(rows)
    expect(csv).toContain('Section: B2B')
    expect(csv).not.toContain('Section: B2CS')
  })
})
