import 'dotenv/config'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import * as XLSX from 'xlsx'
import { prisma } from '@/lib/db'
import { gstr1Return, gstr1Workbook, gstr1SectionCsv, B2CL_THRESHOLD } from '@/lib/gstr1-return'

const MONTH = '2030-06'
const D = (day: number) => new Date(Date.UTC(2030, 5, day))

let bizId = '', otherBizId = ''
let regParty = '', unregParty = '', interParty = ''

interface Ln { hsn: string; rate: number; qty: number; unit?: string; taxable: number; inter?: boolean }
async function invoice(o: { number: string; date: Date; party?: string; pos: string; inter: boolean; lines: Ln[]; status?: 'UNPAID' | 'CANCELLED'; isGst?: boolean; biz?: string }) {
  const lines = o.lines.map((l) => {
    const tax = +(l.taxable * l.rate / 100).toFixed(2)
    return { description: l.hsn + ' item', hsnCode: l.hsn, qty: String(l.qty), unit: l.unit ?? 'PCS', rate: String(l.taxable / l.qty), gstRatePct: String(l.rate),
      taxableValue: String(l.taxable), cgstAmt: o.inter ? '0' : String(tax / 2), sgstAmt: o.inter ? '0' : String(tax / 2), igstAmt: o.inter ? String(tax) : '0', lineTotal: String(l.taxable + tax) }
  })
  const sub = lines.reduce((s, l) => s + Number(l.taxableValue), 0)
  const tax = lines.reduce((s, l) => s + Number(l.cgstAmt) + Number(l.sgstAmt) + Number(l.igstAmt), 0)
  return prisma.invoice.create({ data: {
    businessId: o.biz ?? bizId, partyId: o.party, number: o.number, date: o.date, placeOfSupplyState: o.pos, isInterState: o.inter, isGst: o.isGst ?? true,
    subTotal: String(sub), cgstAmt: o.inter ? '0' : String(tax / 2), sgstAmt: o.inter ? '0' : String(tax / 2), igstAmt: o.inter ? String(tax) : '0',
    total: String(sub + tax), amountPaid: '0', status: o.status ?? 'UNPAID', lines: { create: lines } } })
}
async function creditNote(o: { number: string; date: Date; party: string; inter: boolean; lines: Ln[] }) {
  const lines = o.lines.map((l) => {
    const tax = +(l.taxable * l.rate / 100).toFixed(2)
    return { description: 'ret', hsnCode: l.hsn, qty: String(l.qty), unit: l.unit ?? 'PCS', rate: String(l.taxable / l.qty), gstRatePct: String(l.rate), taxableValue: String(l.taxable),
      cgstAmt: o.inter ? '0' : String(tax / 2), sgstAmt: o.inter ? '0' : String(tax / 2), igstAmt: o.inter ? String(tax) : '0', lineTotal: String(l.taxable + tax) }
  })
  const sub = lines.reduce((s, l) => s + Number(l.taxableValue), 0)
  const tax = lines.reduce((s, l) => s + Number(l.cgstAmt) + Number(l.sgstAmt) + Number(l.igstAmt), 0)
  return prisma.creditNote.create({ data: { businessId: bizId, partyId: o.party, number: o.number, date: o.date, isGst: true, isInterState: o.inter,
    subTotal: String(sub), cgstAmt: String(o.inter ? 0 : tax / 2), sgstAmt: String(o.inter ? 0 : tax / 2), igstAmt: String(o.inter ? tax : 0), total: String(sub + tax), lines: { create: lines } } })
}

beforeAll(async () => {
  bizId = (await prisma.business.create({ data: { name: 'G1 Biz', stateCode: '33', invoicePrefix: 'G1-', nonGstPrefix: 'G1N-' } })).id
  otherBizId = (await prisma.business.create({ data: { name: 'G1 Other', stateCode: '33', invoicePrefix: 'GO-', nonGstPrefix: 'GON-' } })).id
  regParty = (await prisma.party.create({ data: { businessId: bizId, name: 'Reg Ltd', type: 'CUSTOMER', gstin: '27AAPFU0939F1ZV', stateCode: '27' } })).id
  unregParty = (await prisma.party.create({ data: { businessId: bizId, name: 'Local Shop', type: 'CUSTOMER', stateCode: '33' } })).id
  interParty = (await prisma.party.create({ data: { businessId: bizId, name: 'Far Buyer', type: 'CUSTOMER', stateCode: '29' } })).id

  // B2B: two rates on one invoice, inter-state to a registered buyer
  await invoice({ number: 'G1/30-31/0001', date: D(5), party: regParty, pos: '27', inter: true, lines: [{ hsn: '8414', rate: 18, qty: 2, taxable: 2000 }, { hsn: '8539', rate: 12, qty: 4, taxable: 400 }] })
  // B2CL: unregistered inter-state above the threshold
  await invoice({ number: 'G1/30-31/0002', date: D(6), party: interParty, pos: '29', inter: true, lines: [{ hsn: '8414', rate: 18, qty: 1, taxable: 150000 }] })
  // B2CS: small inter-state, and intra-state walk-in
  await invoice({ number: 'G1/30-31/0003', date: D(7), party: interParty, pos: '29', inter: true, lines: [{ hsn: '8414', rate: 18, qty: 1, taxable: 5000 }] })
  await invoice({ number: 'G1/30-31/0004', date: D(8), party: undefined, pos: '33', inter: false, lines: [{ hsn: '8414', rate: 18, qty: 1, taxable: 1000 }] })
  await invoice({ number: 'G1/30-31/0005', date: D(9), party: unregParty, pos: '33', inter: false, lines: [{ hsn: '8414', rate: 18, qty: 1, taxable: 500 }] })
  // Cancelled (excluded from tables, counted in documents), non-GST bill, other month, other business
  await invoice({ number: 'G1/30-31/0006', date: D(10), party: regParty, pos: '27', inter: true, status: 'CANCELLED', lines: [{ hsn: '8414', rate: 18, qty: 1, taxable: 9999 }] })
  await invoice({ number: 'G1N/30-31/0001', date: D(11), party: unregParty, pos: '33', inter: false, isGst: false, lines: [{ hsn: '8414', rate: 0, qty: 1, taxable: 700 }] })
  await invoice({ number: 'G1/30-31/0007', date: new Date(Date.UTC(2030, 6, 2)), party: regParty, pos: '27', inter: true, lines: [{ hsn: '8414', rate: 18, qty: 1, taxable: 8888 }] })
  await invoice({ number: 'GO/30-31/0001', date: D(5), pos: '33', inter: false, biz: otherBizId, lines: [{ hsn: '8414', rate: 18, qty: 1, taxable: 7777 }] })
  // Credit notes: to the registered buyer (CDNR) and a small one to the local shop (reduces B2CS)
  await creditNote({ number: 'CR/30-31/0001', date: D(15), party: regParty, inter: true, lines: [{ hsn: '8414', rate: 18, qty: 1, taxable: 1000 }] })
  await creditNote({ number: 'CR/30-31/0002', date: D(16), party: unregParty, inter: false, lines: [{ hsn: '8414', rate: 18, qty: 1, taxable: 200 }] })
})
afterAll(async () => {
  await prisma.business.deleteMany({ where: { id: { in: [bizId, otherBizId] } } })
})

describe('GSTR-1 return', () => {
  it('B2B has one row per invoice per rate, in offline-tool columns', async () => {
    const r = await gstr1Return(bizId, MONTH)
    expect(r.b2b.rows).toHaveLength(2)
    // Rates are listed in ascending order
    const [h12, h18] = r.b2b.rows
    expect(h18.slice(0, 3)).toEqual(['27AAPFU0939F1ZV', 'Reg Ltd', 'G1/30-31/0001'])
    expect(h18[3]).toBe('05-Jun-2030')
    expect(h18[5]).toBe('27-Maharashtra')
    expect(h18[6]).toBe('N')
    expect([h18[10], h18[11]]).toEqual([18, 2000])
    expect([h12[10], h12[11]]).toEqual([12, 400])
    expect(r.b2b.headers).toHaveLength(r.b2b.rows[0].length)
  })

  it('B2CL holds only large inter-state unregistered invoices', async () => {
    const r = await gstr1Return(bizId, MONTH)
    expect(B2CL_THRESHOLD.toNumber()).toBe(100000)
    expect(r.b2cl.rows).toHaveLength(1)
    expect(r.b2cl.rows[0][0]).toBe('G1/30-31/0002')
    expect(r.b2cl.rows[0][3]).toBe('29-Karnataka')
    expect(r.b2cl.rows[0][6]).toBe(150000)
  })

  it('B2CS adds up by state and rate, net of small unregistered credit notes', async () => {
    const r = await gstr1Return(bizId, MONTH)
    const rows = r.b2cs.rows.map((x) => [x[1], x[3], x[4]])
    // Karnataka 18%: 5000. Tamil Nadu 18%: walk-in 1000 + shop 500 − credit note 200 = 1300
    expect(rows).toEqual([['29-Karnataka', 18, 5000], ['33-Tamil Nadu', 18, 1300]])
    expect(r.b2cs.rows[0][0]).toBe('OE')
  })

  it('credit notes: registered to CDNR; nothing large unregistered', async () => {
    const r = await gstr1Return(bizId, MONTH)
    expect(r.cdnr.rows).toHaveLength(1)
    expect(r.cdnr.rows[0].slice(0, 5)).toEqual(['27AAPFU0939F1ZV', 'Reg Ltd', 'CR/30-31/0001', '15-Jun-2030', 'C'])
    expect(r.cdnr.rows[0][11]).toBe(1000)
    expect(r.cdnur.rows).toHaveLength(0)
  })

  it('HSN summary is net of credit notes and uses unit codes', async () => {
    const r = await gstr1Return(bizId, MONTH)
    const h8414 = r.hsn.rows.find((x) => x[0] === '8414' && x[5] === 18)!
    // invoices 2000+150000+5000+1000+500 less credit notes 1000+200
    expect(h8414[6]).toBe(157300)
    expect(h8414[2]).toBe('PCS-PIECES')
    expect(h8414[3]).toBe(2 + 1 + 1 + 1 + 1 - 1 - 1)
    expect(r.hsn.rows.some((x) => x[0] === '8539' && x[5] === 12)).toBe(true)
  })

  it('documents issued include cancelled numbers and separate non-GST bills', async () => {
    const r = await gstr1Return(bizId, MONTH)
    expect(r.docs.rows).toEqual([
      ['Invoices for outward supply', 'G1/30-31/0001', 'G1/30-31/0006', 6, 1],
      ['Bill of supply (non-GST bills)', 'G1N/30-31/0001', 'G1N/30-31/0001', 1, 0],
      ['Credit Note', 'CR/30-31/0001', 'CR/30-31/0002', 2, 0],
    ])
  })

  it('leaves out other months, other businesses, cancelled and non-GST bills', async () => {
    const r = await gstr1Return(bizId, MONTH)
    const everything = JSON.stringify([r.b2b, r.b2cl, r.b2cs, r.cdnr, r.cdnur])
    for (const n of ['0007', 'GO/', 'G1N/', '9999']) expect(everything).not.toContain(n)
    expect((await gstr1Return(bizId, '2030-05')).summary.every((s) => s.count === 0)).toBe(true)
  })

  it('exports a workbook with every table and per-section CSV', async () => {
    const r = await gstr1Return(bizId, MONTH)
    const wb = XLSX.read(gstr1Workbook(r), { type: 'buffer' })
    expect(wb.SheetNames).toEqual(['b2b', 'b2cl', 'b2cs', 'cdnr', 'cdnur', 'hsn', 'docs'])
    expect(XLSX.utils.sheet_to_json(wb.Sheets.b2b)).toHaveLength(2)
    const csv = gstr1SectionCsv(r.b2cl)
    expect(csv.split('\r\n')[0]).toBe('Invoice Number,Invoice date,Invoice Value,Place Of Supply,Applicable % of Tax Rate,Rate,Taxable Value,Cess Amount,E-Commerce GSTIN')
    expect(csv.endsWith('\r\n')).toBe(true)
  })

  it('summary figures reconcile with the tables', async () => {
    const r = await gstr1Return(bizId, MONTH)
    const b2b = r.summary.find((s) => s.section === 'b2b')!
    expect(b2b).toMatchObject({ count: 1, taxable: 2400, tax: 408 }) // 2000*18% + 400*12%
  })
})
