import 'dotenv/config'
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

vi.mock('next/cache', () => ({ revalidatePath: () => {}, revalidateTag: () => {} }))

const redirects: string[] = []
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { redirects.push(url); throw new Error('NEXT_REDIRECT') },
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
}))

const tenant = { businessId: '' }
vi.mock('@/lib/tenant', () => ({
  requireBusiness: async () => ({
    userId: 'test-user',
    business: {
      id: tenant.businessId, name: 'P1 Biz', stateCode: '33',
      invoicePrefix: 'P1-', nonGstPrefix: 'P1N-',
      gstin: null, address: null, phone: null, email: null, logoUrl: null,
    },
  }),
}))

const { prisma } = await import('@/lib/db')
const inv = await import('@/app/(app)/invoices/actions')
const cn = await import('@/app/(app)/credit-notes/actions')
const dn = await import('@/app/(app)/debit-notes/actions')
const est = await import('@/app/(app)/estimates/actions')
const pay = await import('@/app/(app)/payments/actions')
const payOut = await import('@/app/(app)/payment-outs/actions')
const items = await import('@/app/(app)/items/actions')
const pos = await import('@/app/(pos)/pos/actions')
const { createInvoiceCore } = await import('@/lib/create-invoice')
const { csvCell } = await import('@/lib/csv')
const { todayIST, istMonthRange } = await import('@/lib/dates')
const { computeGstr3b } = await import('@/lib/gstr3b')
const { balanceSheet } = await import('@/lib/reports')
const { rebuildLedger } = await import('@/lib/ledger')
const invoiceCsv = await import('@/app/api/invoices/csv/route')
const purchaseCsv = await import('@/app/api/purchases/csv/route')
const expenseCsv = await import('@/app/api/expenses/csv/route')

async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try { return await fn() } catch (e: unknown) {
    if (e instanceof Error && e.message === 'NEXT_REDIRECT') return undefined
    throw e
  }
}
const idle = { status: 'idle' } as const

function line(itemId: string | undefined, qty = 1, rate = 1000) {
  return { itemId, description: 'Thing', hsnCode: '8414', qty, unit: 'PCS', rate, discountPct: 0, gstRatePct: 18 }
}
function docForm(partyId: string, lines: unknown[], extra: Record<string, string> = {}) {
  const f = new FormData()
  f.set('partyId', partyId)
  f.set('date', '2024-01-15')
  f.set('placeOfSupplyState', '33')
  f.set('isGst', 'true')
  f.set('lines', JSON.stringify(lines))
  for (const [k, v] of Object.entries(extra)) f.set(k, v)
  return f
}
async function stockOf(id: string) {
  return Number((await prisma.item.findUniqueOrThrow({ where: { id } })).stockQty)
}

let bizId = '', otherBizId = ''
let partyId = '', party2Id = '', supplierId = '', otherPartyId = ''
let itemId = '', otherItemId = ''

beforeAll(async () => {
  bizId = (await prisma.business.create({ data: { name: 'P1 Biz', stateCode: '33', invoicePrefix: 'P1-', nonGstPrefix: 'P1N-' } })).id
  otherBizId = (await prisma.business.create({ data: { name: 'P1 Other', stateCode: '27', invoicePrefix: 'PO-', nonGstPrefix: 'PON-' } })).id
  tenant.businessId = bizId
  partyId = (await prisma.party.create({ data: { businessId: bizId, name: 'Cust A', type: 'CUSTOMER', stateCode: '33' } })).id
  party2Id = (await prisma.party.create({ data: { businessId: bizId, name: 'Cust B', type: 'CUSTOMER', stateCode: '33' } })).id
  supplierId = (await prisma.party.create({ data: { businessId: bizId, name: 'Supp A', type: 'SUPPLIER', stateCode: '33' } })).id
  otherPartyId = (await prisma.party.create({ data: { businessId: otherBizId, name: 'Other Cust', type: 'CUSTOMER' } })).id
  itemId = (await prisma.item.create({ data: { businessId: bizId, name: 'Fan', unit: 'PCS', salePrice: '1000', gstRatePct: '18', stockQty: '10', purchasePrice: '500' } })).id
  otherItemId = (await prisma.item.create({ data: { businessId: otherBizId, name: 'Other item', unit: 'PCS', salePrice: '500', stockQty: '5' } })).id
})

afterAll(async () => {
  await prisma.business.deleteMany({ where: { id: { in: [bizId, otherBizId] } } })
  await prisma.$disconnect()
})

// ───────────────────────── 1a. Cross-business writes ─────────────────────────
describe('1a tenant ownership on every document type', () => {
  it('credit note rejects another business’s item and leaves its stock alone', async () => {
    const r = await cn.createCreditNoteAction(idle, docForm(partyId, [line(otherItemId)]))
    expect(r.status).toBe('error')
    expect(await stockOf(otherItemId)).toBe(5)
  })
  it('debit note rejects another business’s item', async () => {
    const r = await dn.createDebitNoteAction(idle, docForm(supplierId, [line(otherItemId)]))
    expect(r.status).toBe('error')
    expect(await stockOf(otherItemId)).toBe(5)
  })
  it('estimate rejects another business’s item', async () => {
    const f = docForm(partyId, [line(otherItemId)])
    const r = await est.createEstimateAction(idle, f)
    expect(r.status).toBe('error')
  })
  it('POS rejects another business’s item and party', async () => {
    const base = { placeOfSupplyState: '33', isGst: true, tenders: [{ mode: 'CASH', amount: 5000 }] }
    const r1 = await pos.completePOSSaleAction({ ...base, lines: [{ ...line(otherItemId), itemId: otherItemId }] })
    expect(r1.ok).toBe(false)
    const r2 = await pos.completePOSSaleAction({ ...base, partyId: otherPartyId, lines: [{ ...line(itemId), itemId }] })
    expect(r2.ok).toBe(false)
    expect(await stockOf(otherItemId)).toBe(5)
  })
})

// ───────────────────────── 1b. Payments ─────────────────────────
describe('1b payments', () => {
  let invId = ''
  it('setup invoice (₹1180) for Cust A', async () => {
    await run(() => inv.createInvoiceAction(idle, docForm(partyId, [line(itemId)])))
    invId = (await prisma.invoice.findFirstOrThrow({ where: { businessId: bizId, partyId }, orderBy: { createdAt: 'desc' } })).id
  })

  it('inline allocation above the invoice due is rejected, nothing written', async () => {
    const before = await prisma.payment.count({ where: { businessId: bizId } })
    const f = new FormData()
    f.set('partyId', partyId); f.set('date', '2024-01-16'); f.set('amount', '5000'); f.set('mode', 'CASH')
    f.set(`alloc_${invId}`, '5000')
    const r = await pay.createPaymentAction(idle, f)
    expect(r.status).toBe('error')
    expect(await prisma.payment.count({ where: { businessId: bizId } })).toBe(before)
  })

  it('inline allocation to another party’s invoice is rejected', async () => {
    const f = new FormData()
    f.set('partyId', party2Id); f.set('date', '2024-01-16'); f.set('amount', '100'); f.set('mode', 'CASH')
    f.set(`alloc_${invId}`, '100')
    const r = await pay.createPaymentAction(idle, f)
    expect(r.status).toBe('error')
    const i = await prisma.invoice.findUniqueOrThrow({ where: { id: invId } })
    expect(Number(i.amountPaid)).toBe(0)
  })

  it('supplier inline allocation to another party’s bill is rejected', async () => {
    const f = new FormData()
    f.set('partyId', supplierId); f.set('date', '2024-01-16'); f.set('amount', '100'); f.set('mode', 'CASH')
    f.set('alloc_does-not-exist', '100')
    const r = await payOut.createPurchasePaymentAction(idle, f)
    expect(r.status).toBe('error')
  })

  it('paying a settled invoice reports an error instead of fake success', async () => {
    const f = new FormData()
    f.set('invoiceId', invId); f.set('date', '2024-01-16'); f.set('amount', '1180'); f.set('mode', 'CASH')
    expect((await inv.recordPaymentAction(idle, f)).status).toBe('success')
    const again = await inv.recordPaymentAction(idle, f)
    expect(again.status).toBe('error')
  })

  it('concurrent party payments never over-allocate an invoice', async () => {
    await run(() => inv.createInvoiceAction(idle, docForm(party2Id, [line(itemId)])))
    const target = await prisma.invoice.findFirstOrThrow({ where: { businessId: bizId, partyId: party2Id }, orderBy: { createdAt: 'desc' } })
    const mk = () => {
      const f = new FormData()
      f.set('partyId', party2Id); f.set('date', '2024-01-17'); f.set('amount', '1180'); f.set('mode', 'CASH')
      return f
    }
    await Promise.allSettled([inv.receivePartyPaymentAction(idle, mk()), inv.receivePartyPaymentAction(idle, mk())])
    const allocs = await prisma.paymentAllocation.aggregate({ where: { invoiceId: target.id }, _sum: { amount: true } })
    expect(Number(allocs._sum.amount ?? 0)).toBeLessThanOrEqual(1180)
  })

  it('POS cash over the bill records the bill total only (change is not an advance)', async () => {
    const r = await pos.completePOSSaleAction({
      placeOfSupplyState: '33', isGst: true,
      lines: [{ ...line(itemId), itemId }],
      tenders: [{ mode: 'CASH', amount: 2000 }],
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const p = await prisma.paymentAllocation.findFirstOrThrow({ where: { invoiceId: r.invoiceId }, include: { payment: true } })
    expect(Number(p.payment.amount)).toBe(Number(p.amount))
    expect(Number(p.payment.amount)).toBe(1180)
  })

  it('bulk mark-paid stores a date-only (UTC midnight) payment date', async () => {
    await run(() => inv.createInvoiceAction(idle, docForm(partyId, [line(itemId)])))
    const target = await prisma.invoice.findFirstOrThrow({ where: { businessId: bizId, partyId, status: 'UNPAID' }, orderBy: { createdAt: 'desc' } })
    const f = new FormData(); f.append('ids', target.id)
    await run(() => inv.bulkMarkPaidAction(f))
    const a = await prisma.paymentAllocation.findFirstOrThrow({ where: { invoiceId: target.id }, include: { payment: true } })
    expect(a.payment.date.getTime() % 86_400_000).toBe(0)
  })
})

// ───────────────────────── 1c. Document lifecycle ─────────────────────────
describe('1c lifecycle', () => {
  it('a cancelled invoice cannot be edited back to life', async () => {
    await run(() => inv.createInvoiceAction(idle, docForm(partyId, [line(itemId)])))
    const i = await prisma.invoice.findFirstOrThrow({ where: { businessId: bizId, status: 'UNPAID' }, orderBy: { createdAt: 'desc' } })
    const cancel = new FormData(); cancel.set('invoiceId', i.id)
    await run(() => inv.deleteInvoiceAction(cancel))
    const stockBefore = await stockOf(itemId)
    const r = await inv.updateInvoiceAction(i.id, idle, docForm(partyId, [line(itemId, 3)]))
    expect(r.status).toBe('error')
    expect(await stockOf(itemId)).toBe(stockBefore)
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: i.id } })).status).toBe('CANCELLED')
  })

  it('with payments: cannot change party, cannot drop total below paid, cannot switch GST mode', async () => {
    await run(() => inv.createInvoiceAction(idle, docForm(partyId, [line(itemId, 2)])))
    const i = await prisma.invoice.findFirstOrThrow({ where: { businessId: bizId, status: 'UNPAID' }, orderBy: { createdAt: 'desc' } })
    const f = new FormData()
    f.set('invoiceId', i.id); f.set('date', '2024-01-16'); f.set('amount', '2000'); f.set('mode', 'CASH')
    await inv.recordPaymentAction(idle, f)
    expect((await inv.updateInvoiceAction(i.id, idle, docForm(party2Id, [line(itemId, 2)]))).status).toBe('error')
    expect((await inv.updateInvoiceAction(i.id, idle, docForm(partyId, [line(itemId, 1)]))).status).toBe('error')
    expect((await inv.updateInvoiceAction(i.id, idle, docForm(partyId, [line(itemId, 2)], { isGst: 'false' }))).status).toBe('error')
  })
})

// ───────────────────────── 1d. Stock ─────────────────────────
describe('1d stock', () => {
  it('selling more than on hand is allowed and returns a negative-stock warning', async () => {
    const small = (await prisma.item.create({ data: { businessId: bizId, name: 'Scarce', unit: 'PCS', salePrice: '100', stockQty: '1' } })).id
    const r = await createInvoiceCore(
      { partyId, date: new Date('2024-02-01T00:00:00Z'), placeOfSupplyState: '33', isGst: true, lines: [line(small, 3, 100)] } as never,
      { id: bizId, stateCode: '33' } as never,
    )
    expect(r.invoiceId).toBeTruthy()
    expect(r.warnings.join(' ')).toMatch(/Scarce/)
    expect(await stockOf(small)).toBe(-2)
    const ledger = await prisma.stockLedger.aggregate({ where: { itemId: small }, _sum: { qtyDelta: true } })
    expect(Number(ledger._sum.qtyDelta)).toBe(-3)
  })

  it('stock adjustment keeps 3-decimal quantities and ledger matches cache', async () => {
    const it3 = (await prisma.item.create({ data: { businessId: bizId, name: 'Loose', unit: 'KGS', salePrice: '50', stockQty: '0' } })).id
    const f = new FormData(); f.set('countedQty', '2.375')
    await items.adjustStockAction(it3, idle, f)
    expect(Number((await prisma.item.findUniqueOrThrow({ where: { id: it3 } })).stockQty)).toBe(2.375)
    const l = await prisma.stockLedger.aggregate({ where: { itemId: it3 }, _sum: { qtyDelta: true } })
    expect(Number(l._sum.qtyDelta)).toBe(2.375)
  })

  it('cancelling an invoice with fractional qty restores exact stock', async () => {
    const it3 = (await prisma.item.create({ data: { businessId: bizId, name: 'Frac', unit: 'KGS', salePrice: '50', stockQty: '10' } })).id
    await run(() => inv.createInvoiceAction(idle, docForm(partyId, [line(it3, 1.125, 50)])))
    const i = await prisma.invoice.findFirstOrThrow({ where: { businessId: bizId }, orderBy: { createdAt: 'desc' } })
    const f = new FormData(); f.set('invoiceId', i.id)
    await run(() => inv.deleteInvoiceAction(f))
    expect(await stockOf(it3)).toBe(10)
  })

  it('deleting an item used on a credit note is refused (no FK crash)', async () => {
    const it4 = (await prisma.item.create({ data: { businessId: bizId, name: 'Returned', unit: 'PCS', salePrice: '10', stockQty: '0' } })).id
    await run(() => cn.createCreditNoteAction(idle, docForm(partyId, [line(it4, 1, 10)])))
    redirects.length = 0
    const f = new FormData(); f.set('itemId', it4)
    await run(() => items.deleteItemAction(f))
    expect(redirects.some((r) => r.includes('error='))).toBe(true)
    expect(await prisma.item.findUnique({ where: { id: it4 } })).toBeTruthy()
  })

  it('estimate → invoice moves stock, and converting twice is blocked', async () => {
    const it5 = (await prisma.item.create({ data: { businessId: bizId, name: 'Quoted', unit: 'PCS', salePrice: '100', stockQty: '10' } })).id
    await run(() => est.createEstimateAction(idle, docForm(partyId, [line(it5, 2, 100)])))
    const e = await prisma.estimate.findFirstOrThrow({ where: { businessId: bizId }, orderBy: { createdAt: 'desc' } })
    // Converting opens the invoice form prefilled; saving it carries the estimate id
    await run(() => inv.createInvoiceAction(idle, docForm(partyId, [line(it5, 2, 100)], { estimateId: e.id })))
    expect(await stockOf(it5)).toBe(8)
    const second = await run(() => inv.createInvoiceAction(idle, docForm(partyId, [line(it5, 2, 100)], { estimateId: e.id })))
    expect(second?.status).toBe('error')
    expect(await stockOf(it5)).toBe(8)
    const count = await prisma.invoice.count({ where: { businessId: bizId, lines: { some: { itemId: it5 } } } })
    expect(count).toBe(1)
  })
})

// ───────────────────────── 1e. Reports & dates ─────────────────────────
describe('1e reports and dates', () => {
  it('todayIST: 00:30 IST on the 1st is still the 1st (UTC is still the 31st)', () => {
    const t = todayIST(new Date('2024-01-31T19:00:00Z')) // = 2024-02-01 00:30 IST
    expect(t.toISOString()).toBe('2024-02-01T00:00:00.000Z')
    const r = istMonthRange(new Date('2024-01-31T19:00:00Z'))
    expect(r.start.toISOString()).toBe('2024-02-01T00:00:00.000Z')
    expect(r.end.toISOString()).toBe('2024-03-01T00:00:00.000Z')
  })

  it('GSTR-3B ignores cancelled purchases for ITC', async () => {
    const mk = (billNo: string, status: 'UNPAID' | 'CANCELLED') => prisma.purchase.create({
      data: { businessId: bizId, partyId: supplierId, billNo, date: new Date('2023-06-10T00:00:00Z'),
        isInterState: false, subTotal: '1000', cgstAmt: '90', sgstAmt: '90', igstAmt: '0', total: '1180', amountPaid: '0', status },
    })
    // Input credit needs a GST-registered supplier
    await prisma.party.update({ where: { id: supplierId }, data: { gstin: '27AAPFU0939F1ZV' } })
    await mk('B-OK', 'UNPAID'); await mk('B-CXL', 'CANCELLED')
    const g = await computeGstr3b(bizId, 2023, 6)
    expect(Number(g.itcPurchases.cgst)).toBe(90)
  })

  it('balance sheet: customer advances are a liability, supplier advances an asset', async () => {
    const till = (await prisma.moneyAccount.create({ data: { businessId: otherBizId, name: 'Cash', type: 'CASH' } })).id
    const adv = (await prisma.party.create({ data: { businessId: otherBizId, name: 'Adv cust', type: 'CUSTOMER' } })).id
    await prisma.payment.create({ data: { businessId: otherBizId, partyId: adv, date: new Date('2023-01-01T00:00:00Z'), amount: '700', mode: 'CASH', accountId: till } })
    const sup = (await prisma.party.create({ data: { businessId: otherBizId, name: 'Adv supp', type: 'SUPPLIER' } })).id
    await prisma.purchasePayment.create({ data: { businessId: otherBizId, partyId: sup, date: new Date('2023-01-01T00:00:00Z'), amount: '300', mode: 'CASH', accountId: till } })
    await rebuildLedger(otherBizId) // these rows were written straight to the database, not through an action
    const bs = await balanceSheet(otherBizId, new Date('2024-01-01T00:00:00Z'))
    expect(Number(bs.customerAdvances)).toBe(700)
    expect(Number(bs.supplierAdvances)).toBe(300)
    // customer advance → liabilities side; supplier advance → assets side, counted once each.
    // The cash really moved (700 in, 300 out), so the till holds 400 and the sheet still balances.
    expect(Number(bs.totalLiabilities)).toBe(700)
    expect(Number(bs.cash)).toBe(400)
    expect(Number(bs.totalAssets)).toBe(700)
    expect(bs.balanced).toBe(true)
  })
})

// ───────────────────────── 1f. CSV ─────────────────────────
describe('1f csv', () => {
  it('csvCell defuses formulas and quotes specials', () => {
    expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)")
    expect(csvCell('a,b')).toBe('"a,b"')
    expect(csvCell('say "hi"')).toBe('"say ""hi"""')
    expect(csvCell(null)).toBe('')
  })

  it('invoice CSV defuses a malicious party name and keeps big amounts in one column', async () => {
    const evil = (await prisma.party.create({ data: { businessId: bizId, name: '=HYPERLINK("http://x")', type: 'CUSTOMER' } })).id
    await prisma.invoice.create({ data: { businessId: bizId, partyId: evil, number: '=EVIL-1', date: new Date('2024-03-01T00:00:00Z'),
      placeOfSupplyState: '33', isInterState: false, subTotal: '123456.00', total: '123456.00', amountPaid: '0', status: 'UNPAID' } })
    const res = await invoiceCsv.GET(new Request('http://x/api/invoices/csv?q=EVIL'))
    const text = await res.text()
    expect(text).toContain("'=EVIL-1")
    expect(text).toContain(`"'=HYPERLINK(""http://x"")"`)
    const row = text.split('\n').find((l) => l.includes('EVIL-1'))!
    expect(row).toContain('123456.00') // plain number, not 1,23,456.00 (would split the column)
  })

  it('purchase and expense CSV defuse injected cells', async () => {
    await prisma.purchase.create({ data: { businessId: bizId, partyId: supplierId, billNo: '@BAD', date: new Date('2024-03-01T00:00:00Z'),
      isInterState: false, subTotal: '10', total: '10', amountPaid: '0', status: 'UNPAID' } })
    await prisma.expense.create({ data: { businessId: bizId, date: new Date('2024-03-01T00:00:00Z'), category: '+cmd', amount: '10', mode: 'CASH' } })
    expect(await (await purchaseCsv.GET(new Request('http://x/api/purchases/csv'))).text()).toContain("'@BAD")
    expect(await (await expenseCsv.GET(new Request('http://x/api/expenses/csv'))).text()).toContain("'+cmd")
  })

  it('invalid from/to dates do not crash the export', async () => {
    const res = await invoiceCsv.GET(new Request('http://x/api/invoices/csv?from=garbage&to=also-bad'))
    expect(res.status).toBe(200)
  })
})

// ───────────────────────── 1g. Idempotent offline sync ─────────────────────────
describe('1g idempotent create', () => {
  it('the same clientId creates one invoice and decrements stock once', async () => {
    const it6 = (await prisma.item.create({ data: { businessId: bizId, name: 'Synced', unit: 'PCS', salePrice: '100', stockQty: '10' } })).id
    const d = { partyId, date: new Date('2024-04-01T00:00:00Z'), placeOfSupplyState: '33', isGst: true,
      clientId: 'draft-uuid-1', lines: [line(it6, 2, 100)] }
    const a = await createInvoiceCore(d as never, { id: bizId, stateCode: '33' } as never)
    const b = await createInvoiceCore(d as never, { id: bizId, stateCode: '33' } as never)
    expect(b.invoiceId).toBe(a.invoiceId)
    expect(await stockOf(it6)).toBe(8)
    expect(await prisma.invoice.count({ where: { businessId: bizId, clientId: 'draft-uuid-1' } })).toBe(1)
  })
})

describe('financial-year numbering', () => {
  it('counts per series and per FY, rolls over on 1 April, and numbers by the invoice date', async () => {
    const mk = async (date: string, isGst = true) => {
      await run(() => inv.createInvoiceAction(idle, docForm(partyId, [line(itemId, 1, 100)], { date, isGst: String(isGst) })))
      return (await prisma.invoice.findFirstOrThrow({ where: { businessId: bizId }, orderBy: { createdAt: 'desc' } })).number
    }
    const a = await mk('2030-02-10')
    const b = await mk('2030-03-31')
    const c = await mk('2030-04-01') // new financial year restarts at 0001
    const d = await mk('2030-04-02')
    const bos = await mk('2030-04-03', false) // its own series
    const back = await mk('2030-01-05') // an earlier date continues that year's series
    expect(a).toBe('P1/29-30/0001')
    expect(b).toBe('P1/29-30/0002')
    expect(c).toBe('P1/30-31/0001')
    expect(d).toBe('P1/30-31/0002')
    expect(bos).toBe('P1N/30-31/0001')
    expect(back).toBe('P1/29-30/0003')
    for (const n of [a, b, c, d, bos, back]) expect(n.length).toBeLessThanOrEqual(16)
  })

  it('never hands out the same number twice under concurrency, and a failed create burns none', async () => {
    const before = await prisma.invoice.count({ where: { businessId: bizId } })
    await Promise.all(Array.from({ length: 6 }, () => run(() => inv.createInvoiceAction(idle, docForm(partyId, [line(itemId, 1, 100)], { date: '2031-05-05' })))))
    const nums = (await prisma.invoice.findMany({ where: { businessId: bizId, date: new Date('2031-05-05T00:00:00Z') } })).map((i) => i.number).sort()
    expect(new Set(nums).size).toBe(6)
    expect(nums).toEqual(['P1/31-32/0001', 'P1/31-32/0002', 'P1/31-32/0003', 'P1/31-32/0004', 'P1/31-32/0005', 'P1/31-32/0006'])
    expect(await prisma.invoice.count({ where: { businessId: bizId } })).toBe(before + 6)
  })

  it('credit and debit notes have their own FY series', async () => {
    const f = new FormData()
    f.set('partyId', partyId); f.set('date', '2032-06-01'); f.set('placeOfSupplyState', '33'); f.set('isGst', 'true')
    f.set('lines', JSON.stringify([line(undefined, 1, 100)]))
    await run(() => cn.createCreditNoteAction(idle, f))
    const note = await prisma.creditNote.findFirstOrThrow({ where: { businessId: bizId }, orderBy: { createdAt: 'desc' } })
    expect(note.number).toMatch(/^CR\/32-33\/0001$/)
  })
})
