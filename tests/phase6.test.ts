import 'dotenv/config'
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import * as XLSX from 'xlsx'

vi.mock('next/cache', () => ({ revalidatePath: () => {}, revalidateTag: () => {} }))
const redirects: string[] = []
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { redirects.push(url); throw new Error('NEXT_REDIRECT') },
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
}))

const ctx = { businessId: '' }
vi.mock('@/lib/tenant', () => ({
  requireBusiness: async () => ({
    userId: 'test-user', role: 'OWNER',
    business: { id: ctx.businessId, name: 'P6 Biz', stateCode: '33', invoicePrefix: 'P6-', nonGstPrefix: 'P6N-', lockedThrough: null },
  }),
}))

const { prisma } = await import('@/lib/db')
const items = await import('@/app/(app)/items/actions')
const parties = await import('@/app/(app)/parties/actions')
const inv = await import('@/app/(app)/invoices/actions')
const { buildFullExport } = await import('@/lib/export')

const idle = { status: 'idle' } as const
async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try { return await fn() } catch (e) { if (e instanceof Error && e.message === 'NEXT_REDIRECT') return undefined; throw e }
}
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f }
const num = (d: { toString(): string } | null) => Number(d?.toString() ?? 0)

let bizId = '', otherBizId = ''

function fileForm(rows: unknown[][], name = 'parties.xlsx'): FormData {
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'S')
  const fd = new FormData()
  fd.set('file', new File([new Uint8Array(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer)], name))
  return fd
}

beforeAll(async () => {
  bizId = (await prisma.business.create({ data: { name: 'P6 Biz', stateCode: '33', invoicePrefix: 'P6-', nonGstPrefix: 'P6N-' } })).id
  otherBizId = (await prisma.business.create({ data: { name: 'P6 Other', stateCode: '27', invoicePrefix: 'PO-', nonGstPrefix: 'PON-' } })).id
  ctx.businessId = bizId
  await prisma.item.create({ data: { businessId: otherBizId, name: 'Secret item', salePrice: '1' } })
})
afterAll(async () => {
  await prisma.business.deleteMany({ where: { id: { in: [bizId, otherBizId] } } })
})

describe('item wholesale price and category', () => {
  it('are saved on create and edit', async () => {
    await run(() => items.createItemAction(idle, form({ name: 'Fan', hsnCode: '', barcode: '', unit: 'PCS', salePrice: '1500', wholesalePrice: '1300', category: 'Fans', purchasePrice: '1000', gstRatePct: '18', openingStock: '0', lowStockAt: '' })))
    const it = await prisma.item.findFirstOrThrow({ where: { businessId: bizId, name: 'Fan' } })
    expect([num(it.wholesalePrice), it.category]).toEqual([1300, 'Fans'])
    await run(() => items.updateItemAction(it.id, idle, form({ name: 'Fan', hsnCode: '', barcode: '', unit: 'PCS', salePrice: '1500', wholesalePrice: '', category: 'Ceiling fans', purchasePrice: '1000', gstRatePct: '18', lowStockAt: '' })))
    const after = await prisma.item.findUniqueOrThrow({ where: { id: it.id } })
    expect([after.wholesalePrice, after.category]).toEqual([null, 'Ceiling fans'])
  })
})

describe('party price level, credit limit and import', () => {
  it('price level and credit limit are saved', async () => {
    await run(() => parties.createPartyAction(idle, form({ type: 'CUSTOMER', name: 'Limit Co', phone: '', email: '', gstin: '', stateCode: '33', billingAddress: '', openingBalance: '0', priceLevel: 'WHOLESALE', creditLimit: '1000' })))
    const p = await prisma.party.findFirstOrThrow({ where: { businessId: bizId, name: 'Limit Co' } })
    expect([p.priceLevel, num(p.creditLimit)]).toEqual(['WHOLESALE', 1000])
  })

  it('a bill that takes a customer over their limit still saves, with a warning', async () => {
    const p = await prisma.party.findFirstOrThrow({ where: { businessId: bizId, name: 'Limit Co' } })
    redirects.length = 0
    await run(() => inv.createInvoiceAction(idle, form({ partyId: p.id, date: '2030-02-01', placeOfSupplyState: '33', isGst: 'false', lines: JSON.stringify([{ description: 'Goods', qty: 1, unit: 'PCS', rate: 600, discountPct: 0, gstRatePct: 0 }]) })))
    expect(redirects[0]).not.toContain('warning') // 600 owed, limit 1000
    redirects.length = 0
    await run(() => inv.createInvoiceAction(idle, form({ partyId: p.id, date: '2030-02-02', placeOfSupplyState: '33', isGst: 'false', lines: JSON.stringify([{ description: 'Goods', qty: 1, unit: 'PCS', rate: 600, discountPct: 0, gstRatePct: 0 }]) })))
    expect(redirects[0]).toContain('warning=over-credit-limit') // 1200 owed
    expect(await prisma.invoice.count({ where: { businessId: bizId, partyId: p.id } })).toBe(2)
  })

  it('imports parties, skipping duplicates and bad rows', async () => {
    const H = ['Party Name', 'Type', 'Phone', 'Email', 'GSTIN', 'State', 'Address', 'Opening Balance', 'Price Level', 'Credit Limit']
    const res = await parties.importPartiesAction({ status: 'idle' }, fileForm([
      H,
      ['New One', 'Customer', '9000000001', '', '', 'Tamil Nadu', '', 100, 'Wholesale', 5000],
      ['New Two', 'Supplier', '', '', '27AAPFU0939F1ZV', '', '', 0, '', ''],
      ['limit co', 'Customer', '', '', '', '', '', 0, '', ''], // duplicate of an existing party (case-insensitive)
      ['New One', 'Customer', '', '', '', '', '', 0, '', ''], // duplicate within the file
      ['Broken', 'Customer', '', 'bad-email', '', '', '', 0, '', ''],
    ]))
    expect(res.status).toBe('done')
    if (res.status !== 'done') return
    expect(res.created).toBe(2)
    expect(res.skipped.map((s) => s.row)).toEqual([4, 5, 6])
    const one = await prisma.party.findFirstOrThrow({ where: { businessId: bizId, name: 'New One' } })
    expect([one.stateCode, one.priceLevel, num(one.creditLimit), num(one.openingBalance)]).toEqual(['33', 'WHOLESALE', 5000, 100])
    expect((await prisma.party.findFirstOrThrow({ where: { businessId: bizId, name: 'New Two' } })).stateCode).toBe('27')
    expect((await parties.importPartiesAction({ status: 'idle' }, new FormData())).status).toBe('error')
  })
})

describe('full data export', () => {
  it('has every sheet, this business only, with real figures', async () => {
    const { file, counts } = await buildFullExport(bizId)
    const wb = XLSX.read(file, { type: 'buffer' })
    expect(wb.SheetNames).toEqual([
      'Items', 'Parties', 'Invoices', 'Invoice lines', 'Credit notes', 'Purchases', 'Purchase lines', 'Debit notes',
      'Money in', 'Money out', 'Expenses', 'Loans', 'Loan payments', 'Accounts', 'Account transfers', 'Stock movements',
    ])
    expect(counts['Invoices']).toBe(2)
    expect(counts['Invoice lines']).toBe(2)
    const invoices = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['Invoices'])
    expect(invoices.map((r) => r['Customer'])).toEqual(['Limit Co', 'Limit Co'])
    expect(invoices[0]['Total']).toBe(600)
    const itemRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['Items'])
    expect(itemRows.map((r) => r['Name'])).toEqual(['Fan']) // not "Secret item" from the other business
    expect(itemRows[0]['Category']).toBe('Ceiling fans')
    const parts = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['Parties'])
    expect(parts.length).toBe(counts['Parties'])
  })
})
