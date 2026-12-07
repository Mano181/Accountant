import 'dotenv/config'
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { makeHistoryVyb, HISTORY_EXPECTED } from './vyb-history-fixture'

vi.mock('next/cache', () => ({ revalidatePath: () => {}, revalidateTag: () => {} }))
const redirects: string[] = []
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { redirects.push(url); throw new Error('NEXT_REDIRECT') },
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
}))

const ctx = { businessId: '', role: 'OWNER' as 'OWNER' | 'STAFF' }
vi.mock('@/lib/tenant', () => ({
  requireBusiness: async () => ({
    userId: null, role: ctx.role,
    business: { id: ctx.businessId, name: 'VH Biz', stateCode: '34', invoicePrefix: 'INV-', nonGstPrefix: 'BOS-', lockedThrough: null },
  }),
}))

const { prisma } = await import('@/lib/db')
const act = await import('@/app/(app)/settings/vyapar-import/actions')
const { importHistory, HistoryImportRefused } = await import('@/lib/vyapar-history')
const { readVyaparHistory } = await import('@/lib/vyapar-history-read')
const { verifyLedger } = await import('@/lib/ledger')
const { balanceSheet } = await import('@/lib/reports')
const { nextDocumentNumber } = await import('@/lib/numbering')

const idle = { status: 'idle' } as const
async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try { return await fn() } catch (e) { if (e instanceof Error && e.message === 'NEXT_REDIRECT') return undefined; throw e }
}
const form = (bytes: Uint8Array) => { const f = new FormData(); f.set('backupFile', new File([new Uint8Array(bytes)], 'x.vyb')); return f }
const num = (v: { toString(): string } | null | undefined) => (v == null ? 0 : Number(v.toString()))

let vyb: Uint8Array
let bizId = '', otherId = '', restartId = '', dirtyId = '', priorId = ''
const ids: string[] = []
const mk = async (name: string) => { const b = await prisma.business.create({ data: { name, stateCode: '34' } }); ids.push(b.id); return b.id }

beforeAll(async () => {
  vyb = await makeHistoryVyb()
  bizId = await mk('VH Biz'); otherId = await mk('VH Other'); restartId = await mk('VH Restart'); dirtyId = await mk('VH Dirty'); priorId = await mk('VH Prior')
  ctx.businessId = bizId
  await prisma.party.create({ data: { businessId: otherId, name: 'Party A', type: 'CUSTOMER', openingBalance: '77' } })
  await prisma.party.create({ data: { businessId: dirtyId, name: 'Someone', type: 'CUSTOMER' } })
  await prisma.auditLog.create({ data: { businessId: priorId, userName: 'x', action: 'vyapar.import', entity: 'Business', summary: 'Vyapar import as of 2026-04-01: x' } })
})
afterAll(async () => { await prisma.business.deleteMany({ where: { id: { in: ids } } }) })

describe('Vyapar history import: masters and documents', () => {
  it('imports a backup into a fresh business and reports counts', async () => {
    const r = await act.importHistoryAction(idle, form(vyb))
    expect(r.status).toBe('done')
    expect(r.created).toMatchObject({
      parties: 4, items: 4, openingStock: 1, accounts: 1, invoices: 5, cancelledInvoices: 1, purchases: 3, creditNotes: 2, debitNotes: 2,
      adjustments: 3, estimates: 1, proformas: 1, saleOrders: 1, challans: 1, creditNoteLinks: 1,
    })
    expect(r.alreadyThere).toBe(0)
    expect(r.issues).toMatchObject({ amountOnly: 2, lineDiscountInRate: 1 })
    expect(await prisma.party.count({ where: { businessId: bizId } })).toBe(4)
    expect(await prisma.item.count({ where: { businessId: bizId } })).toBe(4) // the service item is not an item
  })

  it('writes parties with their year-start openings (not the current balance) and the Cash account', async () => {
    const p = async (name: string) => prisma.party.findFirstOrThrow({ where: { businessId: bizId, name } })
    expect(await p('Party A')).toMatchObject({ type: 'CUSTOMER', stateCode: '33' })
    expect(num((await p('Party A')).openingBalance)).toBe(500)
    expect(await p('Party B')).toMatchObject({ type: 'SUPPLIER' })
    expect(num((await p('Party B')).openingBalance)).toBe(300)
    expect((await p('Party C')).type).toBe('BOTH')
    const cash = await prisma.moneyAccount.findFirstOrThrow({ where: { businessId: bizId, type: 'CASH' } })
    expect(num(cash.openingBalance)).toBe(100.5)
  })

  it('makes every invoice, purchase and note total equal Vyapar to the paisa', async () => {
    const inv = await prisma.invoice.findMany({ where: { businessId: bizId } })
    const live = inv.filter((i) => i.status !== 'CANCELLED')
    expect(live.reduce((t, i) => t + num(i.total), 0).toFixed(2)).toBe(HISTORY_EXPECTED.liveSales)
    const byNo = Object.fromEntries(inv.map((i) => [i.number, i]))
    expect(num(byNo['INV-1011'].total)).toBe(118)
    expect(num(byNo['INV-1012'].total)).toBe(32) // 27 + Shipping 5
    expect(num(byNo['INV-1013'].total)).toBe(360) // 400 less document discount 40
    expect(num(byNo['INV-1014'].total)).toBe(236) // document-level GST
    expect(num(byNo['INV-1015'].total)).toBe(100)
    expect(num(byNo['INV-1015'].roundOff)).toBe(0.4)
    expect(num(byNo['INV-1016'].total)).toBe(50)
    const purchases = await prisma.purchase.findMany({ where: { businessId: bizId } })
    expect(purchases.reduce((t, i) => t + num(i.total), 0).toFixed(2)).toBe(HISTORY_EXPECTED.purchases)
    const cn = await prisma.creditNote.findMany({ where: { businessId: bizId } })
    expect(cn.reduce((t, i) => t + num(i.total), 0).toFixed(2)).toBe(HISTORY_EXPECTED.creditNotes)
    const dn = await prisma.debitNote.findMany({ where: { businessId: bizId } })
    expect(dn.reduce((t, i) => t + num(i.total), 0).toFixed(2)).toBe(HISTORY_EXPECTED.debitNotes)
    // Totals sit consistently with their parts (sub + tax + round-off)
    for (const i of inv) expect(num(i.subTotal) + num(i.cgstAmt) + num(i.sgstAmt) + num(i.igstAmt) + num(i.roundOff)).toBeCloseTo(num(i.total), 2)
  })

  it('folds document-level items into lines', async () => {
    const s3 = await prisma.invoice.findFirstOrThrow({ where: { businessId: bizId, number: 'INV-1013' }, include: { lines: true } })
    expect(s3.lines.map((l) => [l.description, num(l.rate), l.itemId === null])).toEqual([['Item Z', 100, false], ['Discount', -40, true]])
    expect(s3.notes).toBe('Test note')
    const s2 = await prisma.invoice.findFirstOrThrow({ where: { businessId: bizId, number: 'INV-1012' }, include: { lines: true } })
    expect(s2.lines.map((l) => l.description)).toEqual(['Item Y', 'Shipping'])
    expect(num(s2.lines[0].discountPct)).toBe(10)
    const s4 = await prisma.invoice.findFirstOrThrow({ where: { businessId: bizId, number: 'INV-1014' }, include: { lines: true } })
    expect(num(s4.lines[0].gstRatePct)).toBe(18)
    expect(num(s4.cgstAmt) + num(s4.sgstAmt)).toBe(36)
    const p2 = await prisma.purchase.findFirstOrThrow({ where: { businessId: bizId, billNo: 'B-77' }, include: { lines: true } })
    expect(p2.lines.map((l) => l.description)).toEqual(['Item X', 'Packaging'])
    const p3 = await prisma.purchase.findFirstOrThrow({ where: { businessId: bizId, billNo: 'VYP-12' }, include: { lines: true } })
    expect([num(p3.lines[0].rate), num(p3.lines[0].taxableValue), num(p3.total)]).toEqual([60, 240, 240]) // net rate, exact amounts
    const cn2 = await prisma.creditNote.findFirstOrThrow({ where: { businessId: bizId, number: 'SR-1012' }, include: { lines: true } })
    expect(cn2.lines).toHaveLength(1)
    expect(cn2.lines[0]).toMatchObject({ itemId: null, description: 'Sales return (no items)' })
  })

  it('keeps legacy numbers verbatim and continues the counters so new numbers cannot clash', async () => {
    const nos = (await prisma.invoice.findMany({ where: { businessId: bizId }, select: { number: true } })).map((i) => i.number).sort()
    expect(nos).toEqual(['INV-1011', 'INV-1012', 'INV-1013', 'INV-1014', 'INV-1015', 'INV-1016'])
    expect((await prisma.purchase.findMany({ where: { businessId: bizId }, select: { billNo: true } })).map((p) => p.billNo).sort()).toEqual(['B-77', 'VYP-10', 'VYP-12'])
    expect((await prisma.creditNote.findMany({ where: { businessId: bizId }, select: { number: true } })).map((p) => p.number).sort()).toEqual(['SR-1011', 'SR-1012'])
    expect((await prisma.debitNote.findMany({ where: { businessId: bizId }, select: { number: true } })).map((p) => p.number).sort()).toEqual(['VYP-22', 'VYP-23'])
    const counters = await prisma.documentCounter.findMany({ where: { businessId: bizId }, orderBy: { series: 'asc' } })
    expect(counters.map((c) => [c.series, c.fy, c.next])).toEqual([['CREDIT_NOTE', '26-27', 2], ['INVOICE', '26-27', 6], ['NONGST', '26-27', 6]])
    const gst = await prisma.$transaction((tx) => nextDocumentNumber(tx, { businessId: bizId, series: 'INVOICE', prefix: 'INV-', date: new Date('2026-12-01T00:00:00Z') }))
    const nonGst = await prisma.$transaction((tx) => nextDocumentNumber(tx, { businessId: bizId, series: 'NONGST', prefix: 'BOS-', date: new Date('2026-12-01T00:00:00Z') }))
    expect([gst, nonGst]).toEqual(['INV/26-27/0007', 'BOS/26-27/0007'])
    expect(nos).not.toContain(gst)
    expect((await prisma.business.findUniqueOrThrow({ where: { id: bizId } })).nextEstimateNo).toBe(1012) // after EST-1011
    expect((await prisma.creditNote.findFirstOrThrow({ where: { businessId: bizId, number: 'SR-1011' } })).invoiceId)
      .toBe((await prisma.invoice.findFirstOrThrow({ where: { businessId: bizId, number: 'INV-1011' } })).id)
  })

  it('replays stock so each item ends at the quantity Vyapar holds, inflows first within a date', async () => {
    const items = await prisma.item.findMany({ where: { businessId: bizId } })
    for (const it of items) expect(it.stockQty.toString(), it.name).toBe(HISTORY_EXPECTED.stock[it.name])
    // Item Y was sold (3) before it was bought (10)
    const y = items.find((i) => i.name === 'Item Y')!
    const yRows = await prisma.stockLedger.findMany({ where: { itemId: y.id, NOT: { refType: 'STOCK_REVALUATION' } }, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] })
    expect(yRows.map((r) => num(r.qtyDelta))).toEqual([-3, 10, -2])
    // Item Z: the sale and the purchase share a date and the sale has the lower id; the purchase still goes first, so the sale is costed
    const z = items.find((i) => i.name === 'Item Z')!
    const zRows = await prisma.stockLedger.findMany({ where: { itemId: z.id }, orderBy: { createdAt: 'asc' } })
    expect(zRows.map((r) => [r.reason, num(r.qtyDelta), num(r.valueDelta)])).toEqual([['PURCHASE', 4, 240], ['SALE', -4, -240]])
    expect(num(z.stockValue)).toBe(0)
    // Item W: opening 5 at 20, adjustments (+2 at average cost, +1 at 30, -1 at average cost), then a sale
    const w = items.find((i) => i.name === 'Item W')!
    const wValue = (await prisma.stockLedger.findMany({ where: { itemId: w.id, NOT: { refType: 'STOCK_REVALUATION' } } })).reduce((t, r) => t + num(r.valueDelta), 0)
    expect(wValue).toBe(127.5) // before the revaluation to Vyapar's value
    const opening = await prisma.stockLedger.findFirstOrThrow({ where: { itemId: w.id, reason: 'OPENING' } })
    expect([num(opening.qtyDelta), num(opening.valueDelta), opening.date.toISOString().slice(0, 10)]).toEqual([5, 100, '2026-04-01'])
  })

  it('keeps a cancelled sale as CANCELLED with its number and moves no stock', async () => {
    const c = await prisma.invoice.findFirstOrThrow({ where: { businessId: bizId, number: 'INV-1016' }, include: { lines: true } })
    expect(c).toMatchObject({ status: 'CANCELLED', isGst: false })
    expect(c.lines).toHaveLength(1)
    expect(await prisma.stockLedger.count({ where: { refId: c.id } })).toBe(0)
  })

  it('classifies sales as GST only when they carry tax, and keeps purchase GST as it was', async () => {
    const gst = Object.fromEntries((await prisma.invoice.findMany({ where: { businessId: bizId } })).map((i) => [i.number, i]))
    expect(['INV-1011', 'INV-1012', 'INV-1013', 'INV-1014', 'INV-1015', 'INV-1016'].map((n) => gst[n].isGst)).toEqual([true, false, false, true, false, false])
    expect(num(gst['INV-1011'].cgstAmt)).toBe(9)
    expect(gst['INV-1012']).toMatchObject({ placeOfSupplyState: '33', isInterState: true }) // Tamil Nadu, business in 34
    expect(gst['INV-1011']).toMatchObject({ placeOfSupplyState: '34', isInterState: false })
    const p1 = await prisma.purchase.findFirstOrThrow({ where: { businessId: bizId, billNo: 'VYP-10' } })
    expect(num(p1.cgstAmt) + num(p1.sgstAmt)).toBe(18)
  })

  it('creates estimates, proformas, orders and challans with their kinds, statuses and numbers', async () => {
    const e = await prisma.estimate.findMany({ where: { businessId: bizId }, orderBy: { number: 'asc' } })
    expect(e.map((x) => [x.number, x.kind, x.status, x.isGst, num(x.total)])).toEqual([['EST-1011', 'ESTIMATE', 'ACCEPTED', true, 177], ['PRO-1012', 'PROFORMA', 'SENT', false, 100]])
    expect(e[0].validUntil?.toISOString().slice(0, 10)).toBe('2026-05-20')
    const so = await prisma.saleOrder.findFirstOrThrow({ where: { businessId: bizId }, include: { invoices: true, lines: true } })
    expect(so).toMatchObject({ number: 'SO-1011', status: 'CLOSED' })
    expect(so.invoices.map((i) => i.number)).toEqual(['INV-1011'])
    expect(num(so.lines[0].fulfilledQty)).toBe(1)
    const dc = await prisma.deliveryChallan.findFirstOrThrow({ where: { businessId: bizId }, include: { invoice: true, lines: true } })
    expect(dc).toMatchObject({ number: 'DC-1011', status: 'BILLED' })
    expect(dc.invoice?.number).toBe('INV-1014')
    expect(dc.billedAt?.toISOString().slice(0, 10)).toBe('2026-05-01')
    // None of them touched stock or the ledger
    expect(await prisma.journalEntry.count({ where: { businessId: bizId, sourceId: { in: [e[0].id, e[1].id, so.id, dc.id] } } })).toBe(0)
  })

  it('leaves the ledger clean and the balance sheet balanced at several dates', async () => {
    expect(await verifyLedger(bizId)).toEqual([])
    for (const d of ['2026-03-31', '2026-04-01', '2026-04-10', '2026-05-02', '2026-05-31', '2026-12-31']) {
      const bs = await balanceSheet(bizId, new Date(`${d}T00:00:00Z`))
      expect(bs.difference.toNumber(), d).toBeCloseTo(0, 2)
    }
  })

  it('audits with counts', async () => {
    const logs = await prisma.auditLog.findMany({ where: { businessId: bizId, action: 'vyapar.history' } })
    expect(logs).toHaveLength(1)
    expect(logs[0].summary).toMatch(/invoices 5.*purchases 3/)
    expect(logs[0].summary).not.toMatch(/Party|Item /)
  })

  it('records the id maps in the database and a re-run adds nothing', async () => {
    const before = await prisma.vyaparImportMap.count({ where: { businessId: bizId } })
    expect(before).toBeGreaterThan(20)
    const r = await act.importHistoryAction(idle, form(vyb))
    expect(r.status).toBe('done')
    expect(r.created).toEqual({})
    expect(r.alreadyThere).toBeGreaterThan(20)
    expect(await prisma.vyaparImportMap.count({ where: { businessId: bizId } })).toBe(before)
    expect(await prisma.invoice.count({ where: { businessId: bizId } })).toBe(6)
    expect(await prisma.item.count({ where: { businessId: bizId } })).toBe(4)
    expect(await verifyLedger(bizId)).toEqual([])
  })

  it('refuses a business that already has data or a previous Vyapar import', async () => {
    const model = await readVyaparHistory(vyb)
    await expect(importHistory(prisma, dirtyId, model)).rejects.toBeInstanceOf(HistoryImportRefused)
    await expect(importHistory(prisma, priorId, model)).rejects.toThrow(/already had a Vyapar import/)
    expect(await prisma.invoice.count({ where: { businessId: dirtyId } })).toBe(0)
    await prisma.business.update({ where: { id: dirtyId }, data: { lockedThrough: new Date('2026-03-31T00:00:00Z') } })
    await prisma.party.deleteMany({ where: { businessId: dirtyId } })
    await expect(importHistory(prisma, dirtyId, model)).rejects.toThrow(/locked/)
  })

  it('resumes after an interruption without duplicating anything', async () => {
    const model = await readVyaparHistory(vyb)
    let docChunks = 0
    await expect(importHistory(prisma, restartId, model, {
      onProgress: (p) => { if (p.phase === 'documents' && ++docChunks === 1) throw new Error('stop here') },
    })).rejects.toThrow('stop here')
    const partial = await prisma.invoice.count({ where: { businessId: restartId } })
    expect(partial).toBeGreaterThan(0)
    expect(await prisma.invoice.count({ where: { businessId: restartId } })).toBeLessThan(6)
    expect(await prisma.estimate.count({ where: { businessId: restartId } })).toBe(0)

    const r = await importHistory(prisma, restartId, model)
    expect(r.alreadyThere).toBeGreaterThan(8)
    expect(r.created.parties).toBeUndefined()
    expect(await prisma.invoice.count({ where: { businessId: restartId } })).toBe(6)
    expect(await prisma.purchase.count({ where: { businessId: restartId } })).toBe(3)
    expect(await prisma.stockLedger.count({ where: { businessId: restartId } })).toBe(await prisma.stockLedger.count({ where: { businessId: bizId, NOT: { refType: 'STOCK_REVALUATION' } } }))
    for (const it of await prisma.item.findMany({ where: { businessId: restartId } })) expect(it.stockQty.toString()).toBe(HISTORY_EXPECTED.stock[it.name])
    expect(await verifyLedger(restartId)).toEqual([])
    expect((await balanceSheet(restartId, new Date('2026-12-31T00:00:00Z'))).difference.toNumber()).toBeCloseTo(0, 2)
    expect(await prisma.documentCounter.count({ where: { businessId: restartId } })).toBe(3)
    // And once more: nothing new
    const again = await importHistory(prisma, restartId, model)
    expect(again.created).toEqual({})
    expect(r.maps.invoices.size).toBe(6)
    expect([...r.maps.parties.keys()].sort()).toEqual([1, 2, 3, 4])
  })

  it('is owner-only and leaves other businesses untouched', async () => {
    ctx.role = 'STAFF'
    redirects.length = 0
    expect(await run(() => act.importHistoryAction(idle, form(vyb)))).toBeUndefined()
    expect(redirects).toEqual(['/dashboard?error=owner-only'])
    ctx.role = 'OWNER'
    expect(await prisma.party.count({ where: { businessId: otherId } })).toBe(1)
    expect(await prisma.invoice.count({ where: { businessId: otherId } })).toBe(0)
    expect(await prisma.vyaparImportMap.count({ where: { businessId: otherId } })).toBe(0)
    // Everything imported belongs to the business it was imported into
    const foreign = await prisma.invoiceLine.count({ where: { invoice: { businessId: bizId }, item: { businessId: { not: bizId } } } })
    expect(foreign).toBe(0)
    expect(await prisma.invoice.count({ where: { businessId: bizId, party: { businessId: { not: bizId } } } })).toBe(0)
  })

  it('refuses a damaged or empty upload with a message', async () => {
    const bad = await act.importHistoryAction(idle, form(new Uint8Array([80, 75, 3, 4, 0, 0])))
    expect(bad.status).toBe('error')
    const none = await act.importHistoryAction(idle, new FormData())
    expect(none.status).toBe('error')
  })
})
