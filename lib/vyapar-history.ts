import Decimal from 'decimal.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import { audit } from './audit'
import { postSource } from './ledger'
import { moveStock, receiveStock } from './stock'
import { insertItemWithOpening } from './item-create'
import { fyCode } from './numbering'
import { recalcSaleOrder } from './orders'
import type { ItemInput } from './schemas/item'
import { documentNumber, estimateStatus, legacySequence, mapDocument, nextEstimateCounter, orderStatusOf, type MappedDoc, type MapContext } from './vyapar-history-map'
import type { HistoryDoc, VyaparHistory } from './vyapar-history-read'

/**
 * Writing a Vyapar backup's history (masters and documents) into a fresh business. Payments, expenses, loans, cash
 * adjustments and stock revaluation are the next step; this one leaves their hook points and the id maps they need.
 *
 * Restartable: every row written is recorded in `VyaparImportMap` (kind + Vyapar id -> app id) in the same transaction,
 * so a run that stopped part-way resumes by skipping what the map already holds. The map is a table of its own rather
 * than a field on each model because six document models and the masters would all need one; it also hands the next
 * step its txn_id -> app id lookups. Work is committed in chunks (a month of documents at a time).
 */

type Tx = Prisma.TransactionClient

export class HistoryImportRefused extends Error {}

export interface HistoryProgress {
  phase: 'parties' | 'items' | 'accounts' | 'documents' | 'finish'
    | 'payments' | 'notes' | 'advances' | 'expenses' | 'loans' | 'adjustments' | 'revaluation' | 'ledger'
  done: number
  total: number
}

export interface HistoryImportOptions {
  userId?: string | null
  /** Owner decision 2: a sale with no tax is a non-GST bill (default true). False makes every sale a GST invoice. */
  zeroTaxAsNonGst?: boolean
  /** Called after each chunk commits. Throwing from it stops the import there (a later run resumes). */
  onProgress?: (p: HistoryProgress) => void | Promise<void>
}

export interface HistoryIdMaps {
  /** Vyapar name_id -> Party.id */
  parties: Map<number, string>
  /** Vyapar item_id -> Item.id */
  items: Map<number, string>
  /** Vyapar txn_id -> Invoice.id (live and cancelled sales) */
  invoices: Map<number, string>
  purchases: Map<number, string>
  creditNotes: Map<number, string>
  debitNotes: Map<number, string>
  estimates: Map<number, string>
  saleOrders: Map<number, string>
  challans: Map<number, string>
  cashAccountId: string | null
}

export interface HistoryImportResult {
  /** Rows written by this call (a resumed run counts only the new ones). */
  created: Record<string, number>
  /** Rows that already existed from an earlier, interrupted run. */
  alreadyThere: number
  /** Counts of anything not exactly representable, by code. */
  issues: Record<string, number>
  maps: HistoryIdMaps
}

const D0 = new Decimal(0)
const utc = (s: string) => new Date(`${s}T00:00:00Z`)
const TX_OPTIONS = { timeout: 600_000, maxWait: 30_000 }

/** Why a business cannot take a history import (it has data, or already had a Vyapar import), or null when it is empty. */
export async function historyGuardError(db: PrismaClient, businessId: string): Promise<string | null> {
  const [a, b, c, d, e, f, g, h, i, j, k, l, m, prior] = await Promise.all([
    db.party.count({ where: { businessId } }), db.item.count({ where: { businessId } }), db.invoice.count({ where: { businessId } }),
    db.purchase.count({ where: { businessId } }), db.creditNote.count({ where: { businessId } }), db.debitNote.count({ where: { businessId } }),
    db.estimate.count({ where: { businessId } }), db.saleOrder.count({ where: { businessId } }), db.deliveryChallan.count({ where: { businessId } }),
    db.payment.count({ where: { businessId } }), db.purchasePayment.count({ where: { businessId } }), db.expense.count({ where: { businessId } }),
    db.stockLedger.count({ where: { businessId } }),
    db.auditLog.count({ where: { businessId, action: { in: ['vyapar.import', 'vyapar.history'] } } }),
  ])
  if (a + b + c + d + e + f + g + h + i + j + k + l + m > 0) return 'This business already has parties, items or documents. Import the history into a new, empty business.'
  if (prior > 0) return 'This business already had a Vyapar import. Import the history into a new, empty business.'
  return null
}

export async function importHistory(
  db: PrismaClient,
  businessId: string,
  model: VyaparHistory,
  options: HistoryImportOptions = {},
): Promise<HistoryImportResult> {
  const business = await db.business.findUnique({ where: { id: businessId }, select: { id: true, stateCode: true, estimatePrefix: true, lockedThrough: true } })
  if (!business) throw new HistoryImportRefused('Business not found.')
  if (business.lockedThrough) throw new HistoryImportRefused('The books are locked. Unlock them before importing history.')

  const existing = new Map((await db.vyaparImportMap.findMany({ where: { businessId }, select: { kind: true, vyaparId: true, appId: true } })).map((m) => [`${m.kind}:${m.vyaparId}`, m.appId]))
  const resumed = existing.size > 0
  if (!resumed) {
    const refusal = await historyGuardError(db, businessId)
    if (refusal) throw new HistoryImportRefused(refusal)
  }

  const maps: HistoryIdMaps = {
    parties: new Map(), items: new Map(), invoices: new Map(), purchases: new Map(), creditNotes: new Map(), debitNotes: new Map(),
    estimates: new Map(), saleOrders: new Map(), challans: new Map(), cashAccountId: null,
  }
  const MAP_OF: Record<string, Map<number, string>> = {
    PARTY: maps.parties, ITEM: maps.items, INVOICE: maps.invoices, PURCHASE: maps.purchases, CREDIT_NOTE: maps.creditNotes,
    DEBIT_NOTE: maps.debitNotes, ESTIMATE: maps.estimates, SALE_ORDER: maps.saleOrders, CHALLAN: maps.challans,
  }
  for (const [key, appId] of existing) {
    const [kind, id] = key.split(':')
    MAP_OF[kind]?.set(Number(id), appId)
    if (kind === 'CASH') maps.cashAccountId = appId
  }

  const created: Record<string, number> = {}
  const issues: Record<string, number> = {}
  let alreadyThere = 0
  const bump = (k: string, by = 1) => { created[k] = (created[k] ?? 0) + by }
  const note = (codes: string[]) => { for (const c of new Set(codes)) issues[c] = (issues[c] ?? 0) + 1 }
  const has = (kind: string, id: number | string) => existing.has(`${kind}:${id}`)
  const remember = async (tx: Tx, kind: string, vyaparId: number | string, appId: string) => {
    await tx.vyaparImportMap.create({ data: { businessId, kind, vyaparId: String(vyaparId), appId } })
    existing.set(`${kind}:${vyaparId}`, appId)
  }
  const progress = async (phase: HistoryProgress['phase'], done: number, total: number) => { await options.onProgress?.({ phase, done, total }) }
  const chunked = async <T>(rows: T[], size: number, phase: HistoryProgress['phase'], run: (tx: Tx, rows: T[]) => Promise<void>) => {
    for (let i = 0; i < rows.length; i += size) {
      await db.$transaction((tx) => run(tx, rows.slice(i, i + size)), TX_OPTIONS)
      await progress(phase, Math.min(i + size, rows.length), rows.length)
    }
  }

  // ---------- 1. parties ----------
  await chunked(model.parties, 100, 'parties', async (tx, rows) => {
    for (const p of rows) {
      if (has('PARTY', p.nameId)) { alreadyThere++; continue }
      const opening = new Decimal(p.opening)
      const party = await tx.party.create({
        data: {
          businessId, type: p.type, name: p.name, phone: p.phone || null, email: p.email || null, gstin: p.gstin || null,
          stateCode: p.stateCode || null, billingAddress: p.address || null, openingBalance: opening.abs().toFixed(2), priceLevel: 'RETAIL',
          creditLimit: p.creditLimit || null,
        },
      })
      await postSource(tx, businessId, 'PARTY_OPEN', party.id)
      maps.parties.set(p.nameId, party.id)
      await remember(tx, 'PARTY', p.nameId, party.id)
      if (p.warnings.length > 0) note(['partyWarning'])
      bump('parties')
    }
  })

  // ---------- 2. items with their opening stock at the financial year's start ----------
  const opening = new Map(model.openingStock.map((o) => [o.itemId, o]))
  await chunked(model.items, 150, 'items', async (tx, rows) => {
    for (const it of rows) {
      if (has('ITEM', it.itemId)) { alreadyThere++; continue }
      const o = opening.get(it.itemId)
      const qty = o ? new Decimal(o.qty) : D0
      const cost = o && qty.greaterThan(0) ? new Decimal(o.value).div(qty).toDecimalPlaces(4) : null
      const input: ItemInput = {
        name: it.name, hsnCode: it.hsn || undefined, unit: it.unit as ItemInput['unit'], salePrice: Number(it.salePrice),
        wholesalePrice: it.wholesalePrice ? Number(it.wholesalePrice) : undefined, category: it.category || undefined,
        purchasePrice: cost ? cost.toNumber() : undefined, gstRatePct: Number(it.gstRatePct), openingStock: qty.toNumber(),
        lowStockAt: it.lowStockAt ? Number(it.lowStockAt) : undefined,
      }
      const item = await insertItemWithOpening(tx, businessId, input, 'OWNER', o ? utc(o.date) : utc(model.backupRange?.from ?? '2026-04-01'))
      maps.items.set(it.itemId, item.id)
      await remember(tx, 'ITEM', it.itemId, item.id)
      bump('items')
      if (qty.greaterThan(0)) bump('openingStock')
    }
  })

  // ---------- 3. the Cash account with Vyapar's opening ----------
  if (!maps.cashAccountId) {
    await db.$transaction(async (tx) => {
      let acc = await tx.moneyAccount.findFirst({ where: { businessId, type: 'CASH' }, orderBy: { createdAt: 'asc' } })
      acc = acc
        ? await tx.moneyAccount.update({ where: { id: acc.id }, data: { openingBalance: model.cash.opening } })
        : await tx.moneyAccount.create({ data: { businessId, name: 'Cash', type: 'CASH', openingBalance: model.cash.opening } })
      await postSource(tx, businessId, 'MONEY_OPEN', acc.id)
      maps.cashAccountId = acc.id
      await remember(tx, 'CASH', 'cash', acc.id)
    }, TX_OPTIONS)
    bump('accounts')
  }
  await progress('accounts', 1, 1)

  // ---------- numbers: verbatim, unique per business (a clash falls back to the synthetic one) ----------
  const numberMap = (groups: HistoryDoc[][]) => {
    const seen = new Set<string>()
    const out = new Map<number, string>()
    for (const d of groups.flat().sort((x, y) => x.txnId - y.txnId)) {
      let n = documentNumber(d)
      if (seen.has(n)) { n = `VYP-${d.txnId}`; note(['duplicateNumber']) }
      seen.add(n)
      out.set(d.txnId, n)
    }
    return out
  }
  const invoiceNo = numberMap([model.sales, model.cancelledSales])
  const creditNo = numberMap([model.creditNotes])
  const debitNo = numberMap([model.debitNotes])
  const estimateNo = numberMap([model.estimates, model.proformas])
  const orderNo = numberMap([model.saleOrders])
  const challanNo = numberMap([model.challans])
  const billNo = new Map<number, string>()
  {
    const seen = new Set<string>()
    for (const d of [...model.purchases].sort((x, y) => x.txnId - y.txnId)) {
      let n = d.number || `VYP-${d.txnId}`
      if (seen.has(`${d.partyId}|${n}`)) { n = `VYP-${d.txnId}`; note(['duplicateNumber']) }
      seen.add(`${d.partyId}|${n}`)
      billNo.set(d.txnId, n)
    }
  }

  const mapCtx = (noItemsText: string): MapContext => ({
    businessState: business.stateCode,
    items: new Map(model.items.filter((i) => maps.items.has(i.itemId)).map((i) => [i.itemId, { name: i.name, hsn: i.hsn, unit: i.unit }])),
    noItemsText,
  })
  const ctxSale = mapCtx('Items (no detail)'), ctxSaleReturn = mapCtx('Sales return (no items)'), ctxPurchaseReturn = mapCtx('Purchase return (no items)')

  const appItem = (id: number | null) => (id === null ? null : maps.items.get(id) ?? null)
  const lineRows = (m: MappedDoc, withDiscount: boolean) => m.lines.map((l, i) => {
    // Purchases and notes have no discount field: the line shows the net rate (its amounts are exact either way)
    let rate = l.rate
    if (!withDiscount && new Decimal(l.discountPct).greaterThan(0) && new Decimal(l.qty).greaterThan(0)) {
      rate = m.totals.lines[i].taxableValue.div(l.qty).toDecimalPlaces(2).toString()
      note(['lineDiscountInRate'])
    }
    return {
      itemId: appItem(l.itemId), description: l.description, hsnCode: l.hsnCode, qty: l.qty, unit: l.unit, rate,
      ...(withDiscount ? { discountPct: l.discountPct } : {}),
      gstRatePct: l.gstRatePct,
      taxableValue: m.totals.lines[i].taxableValue.toString(), cgstAmt: m.totals.lines[i].cgstAmt.toString(),
      sgstAmt: m.totals.lines[i].sgstAmt.toString(), igstAmt: m.totals.lines[i].igstAmt.toString(), lineTotal: m.totals.lines[i].lineTotal.toString(),
    }
  })
  const headerAmounts = (m: MappedDoc) => ({
    subTotal: m.totals.subTotal.toString(), cgstAmt: m.totals.cgstAmt.toString(), sgstAmt: m.totals.sgstAmt.toString(),
    igstAmt: m.totals.igstAmt.toString(), total: m.total.toString(),
  })
  const partyOf = (d: HistoryDoc) => (d.partyId === null ? null : maps.parties.get(d.partyId) ?? null)

  // ---------- 4. stock-bearing documents by date, inflows before outflows within a date ----------
  type Event =
    | { date: string; rank: number; id: number; kind: 'PURCHASE' | 'CREDIT_NOTE' | 'SALE' | 'CANCELLED' | 'DEBIT_NOTE'; doc: HistoryDoc }
    | { date: string; rank: number; id: number; kind: 'ADJUSTMENT'; adj: VyaparHistory['adjustments'][number] }
  const events: Event[] = [
    ...model.purchases.map((doc): Event => ({ date: doc.date, rank: 0, id: doc.txnId, kind: 'PURCHASE', doc })),
    ...model.creditNotes.map((doc): Event => ({ date: doc.date, rank: 1, id: doc.txnId, kind: 'CREDIT_NOTE', doc })),
    ...model.adjustments.filter((a) => a.kind === 'ADD').map((adj): Event => ({ date: adj.date, rank: 2, id: adj.id, kind: 'ADJUSTMENT', adj })),
    ...model.sales.map((doc): Event => ({ date: doc.date, rank: 3, id: doc.txnId, kind: 'SALE', doc })),
    ...model.cancelledSales.map((doc): Event => ({ date: doc.date, rank: 3, id: doc.txnId, kind: 'CANCELLED', doc })),
    ...model.debitNotes.map((doc): Event => ({ date: doc.date, rank: 4, id: doc.txnId, kind: 'DEBIT_NOTE', doc })),
    ...model.adjustments.filter((a) => a.kind === 'REDUCE').map((adj): Event => ({ date: adj.date, rank: 5, id: adj.id, kind: 'ADJUSTMENT', adj })),
  ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.rank - b.rank || a.id - b.id))
  const months: Event[][] = []
  for (const e of events) {
    const last = months[months.length - 1]
    if (last && last[0].date.slice(0, 7) === e.date.slice(0, 7)) last.push(e)
    else months.push([e])
  }
  const nonStockCount = model.estimates.length + model.proformas.length + model.saleOrders.length + model.challans.length
  const totalDocs = events.length + nonStockCount
  let docsDone = 0

  for (const month of months) {
    await db.$transaction(async (tx) => {
      for (const e of month) {
        if (e.kind === 'ADJUSTMENT') {
          if (has('ADJ', e.adj.id)) { alreadyThere++; continue }
          const itemId = maps.items.get(e.adj.itemId)
          if (!itemId) continue
          const qty = new Decimal(e.adj.qty)
          const price = new Decimal(e.adj.atPrice)
          await moveStock(tx, {
            businessId, itemId, qtyDelta: e.adj.kind === 'ADD' ? qty : qty.negated(), date: utc(e.adj.date), reason: 'ADJUSTMENT',
            refType: 'ADJUSTMENT', refId: `vyapar-adj:${e.adj.id}`,
            ...(e.adj.kind === 'ADD' && price.greaterThan(0) ? { value: qty.times(price) } : {}),
          })
          await remember(tx, 'ADJ', e.adj.id, 'adjustment')
          bump('adjustments')
          continue
        }
        const d = e.doc
        const date = utc(d.date)
        if (e.kind === 'SALE' || e.kind === 'CANCELLED') {
          if (has('INVOICE', d.txnId)) { alreadyThere++; continue }
          const m = mapDocument(d, ctxSale)
          note(m.issues)
          if (d.partyId !== null && !partyOf(d)) note(['partyNotImported'])
          const cancelled = e.kind === 'CANCELLED'
          const invoice = await tx.invoice.create({
            data: {
              businessId, partyId: partyOf(d), number: invoiceNo.get(d.txnId)!, clientId: `vyapar:${d.txnId}`, createdById: options.userId ?? null,
              isGst: options.zeroTaxAsNonGst === false ? true : m.isGst, date, dueDate: d.dueDate ? utc(d.dueDate) : null, placeOfSupplyState: m.placeOfSupplyState, isInterState: m.interState,
              ...headerAmounts(m), discountAmt: m.totals.discountAmt.toString(), roundOff: m.roundOff.toString(),
              amountPaid: '0', status: cancelled ? 'CANCELLED' : 'UNPAID', notes: d.description || null, ewayBillNo: d.ewayBillNo || null,
              lines: { create: lineRows(m, true) },
            },
          })
          if (!cancelled) {
            for (const l of m.lines) {
              const itemId = appItem(l.itemId)
              if (!itemId) continue
              await moveStock(tx, { businessId, itemId, qtyDelta: new Decimal(l.qty).negated(), date, reason: 'SALE', refType: 'INVOICE', refId: invoice.id })
            }
          }
          await postSource(tx, businessId, 'INVOICE', invoice.id)
          maps.invoices.set(d.txnId, invoice.id)
          await remember(tx, 'INVOICE', d.txnId, invoice.id)
          bump(cancelled ? 'cancelledInvoices' : 'invoices')
        } else if (e.kind === 'PURCHASE') {
          if (has('PURCHASE', d.txnId)) { alreadyThere++; continue }
          const partyId = partyOf(d)
          if (!partyId) { note(['purchaseWithoutParty']); continue }
          const m = mapDocument(d, ctxSale)
          note(m.issues)
          const purchase = await tx.purchase.create({
            data: {
              businessId, createdById: options.userId ?? null, partyId, billNo: billNo.get(d.txnId)!, isInterState: m.interState, date,
              dueDate: d.dueDate ? utc(d.dueDate) : null, ...headerAmounts(m), roundOff: m.roundOff.toString(), amountPaid: '0', status: 'UNPAID',
              notes: d.description || null, reverseCharge: d.reverseCharge, lines: { create: lineRows(m, false) },
            },
          })
          for (const [i, l] of m.lines.entries()) {
            const itemId = appItem(l.itemId)
            if (!itemId) continue
            await receiveStock(tx, { businessId, itemId, qty: l.qty, rate: l.rate, value: m.totals.lines[i].taxableValue, date, refType: 'PURCHASE', refId: purchase.id })
          }
          await postSource(tx, businessId, 'PURCHASE', purchase.id)
          maps.purchases.set(d.txnId, purchase.id)
          await remember(tx, 'PURCHASE', d.txnId, purchase.id)
          bump('purchases')
        } else if (e.kind === 'CREDIT_NOTE') {
          if (has('CREDIT_NOTE', d.txnId)) { alreadyThere++; continue }
          const partyId = partyOf(d)
          if (!partyId) { note(['noteWithoutParty']); continue }
          const m = mapDocument(d, ctxSaleReturn)
          note(m.issues)
          const cn = await tx.creditNote.create({
            data: {
              businessId, partyId, number: creditNo.get(d.txnId)!, date, reason: d.description || null, isGst: m.isGst, isInterState: m.interState,
              ...headerAmounts(m), amountApplied: '0', status: 'ISSUED', lines: { create: lineRows(m, false) },
            },
          })
          for (const l of m.lines) {
            const itemId = appItem(l.itemId)
            if (!itemId) continue
            await moveStock(tx, { businessId, itemId, qtyDelta: l.qty, date, reason: 'SALES_RETURN', refType: 'CREDIT_NOTE', refId: cn.id })
          }
          await postSource(tx, businessId, 'CREDIT_NOTE', cn.id)
          maps.creditNotes.set(d.txnId, cn.id)
          await remember(tx, 'CREDIT_NOTE', d.txnId, cn.id)
          bump('creditNotes')
        } else {
          if (has('DEBIT_NOTE', d.txnId)) { alreadyThere++; continue }
          const partyId = partyOf(d)
          if (!partyId) { note(['noteWithoutParty']); continue }
          const m = mapDocument(d, ctxPurchaseReturn)
          note(m.issues)
          const dn = await tx.debitNote.create({
            data: {
              businessId, partyId, number: debitNo.get(d.txnId)!, date, reason: d.description || null, isGst: m.isGst, isInterState: m.interState,
              ...headerAmounts(m), amountApplied: '0', status: 'ISSUED', lines: { create: lineRows(m, false) },
            },
          })
          for (const [i, l] of m.lines.entries()) {
            const itemId = appItem(l.itemId)
            if (!itemId) continue
            await moveStock(tx, {
              businessId, itemId, qtyDelta: new Decimal(l.qty).negated(), value: m.totals.lines[i].taxableValue.negated(), date,
              reason: 'PURCHASE_RETURN', refType: 'DEBIT_NOTE', refId: dn.id,
            })
          }
          await postSource(tx, businessId, 'DEBIT_NOTE', dn.id)
          maps.debitNotes.set(d.txnId, dn.id)
          await remember(tx, 'DEBIT_NOTE', d.txnId, dn.id)
          bump('debitNotes')
        }
      }
    }, TX_OPTIONS)
    docsDone += month.length
    await progress('documents', docsDone, totalDocs)
  }

  // ---------- 5. documents that move no stock: estimates, proformas, sale orders, challans ----------
  const typeOf = new Map<number, number>()
  for (const d of [...model.sales, ...model.cancelledSales, ...model.purchases]) typeOf.set(d.txnId, d.type)
  const linkedFrom = (txnId: number) => model.linkedTxns.filter((l) => l.source === txnId).map((l) => l.destination)
  type NonStock = { kind: 'ESTIMATE' | 'PROFORMA' | 'SALE_ORDER' | 'CHALLAN'; doc: HistoryDoc }
  const nonStock: NonStock[] = [
    ...model.estimates.map((doc): NonStock => ({ kind: 'ESTIMATE', doc })), ...model.proformas.map((doc): NonStock => ({ kind: 'PROFORMA', doc })),
    ...model.saleOrders.map((doc): NonStock => ({ kind: 'SALE_ORDER', doc })), ...model.challans.map((doc): NonStock => ({ kind: 'CHALLAN', doc })),
  ]
  await chunked(nonStock, 60, 'documents', async (tx, rows) => {
    for (const { kind, doc: d } of rows) {
      const mapKind = kind === 'PROFORMA' ? 'ESTIMATE' : kind
      if (has(mapKind, d.txnId)) { alreadyThere++; continue }
      const partyId = partyOf(d)
      if (!partyId) { note(['docWithoutParty']); continue }
      const date = utc(d.date)
      if (kind === 'CHALLAN') {
        const invoiceTxn = linkedFrom(d.txnId).find((t) => maps.invoices.has(t) && typeOf.get(t) === 1)
        const invoiceId = invoiceTxn === undefined ? null : maps.invoices.get(invoiceTxn)!
        const invoiceDate = invoiceTxn === undefined ? null : model.sales.find((s) => s.txnId === invoiceTxn)?.date
        const challan = await tx.deliveryChallan.create({
          data: {
            businessId, partyId, number: challanNo.get(d.txnId)!, date, notes: d.description || null,
            status: invoiceId ? 'BILLED' : 'OPEN', invoiceId, billedAt: invoiceDate ? utc(invoiceDate) : null,
            lines: {
              create: d.lines.map((l) => ({
                itemId: appItem(l.itemId), description: (l.itemId !== null ? ctxSale.items.get(l.itemId)?.name : undefined) ?? (l.description || 'Item'),
                hsnCode: (l.itemId !== null ? ctxSale.items.get(l.itemId)?.hsn : undefined) || null, qty: l.qty, unit: l.unit || 'PCS',
              })),
            },
          },
        })
        maps.challans.set(d.txnId, challan.id)
        await remember(tx, 'CHALLAN', d.txnId, challan.id)
        bump('challans')
        continue
      }
      const m = mapDocument(d, ctxSale)
      note(m.issues)
      const amounts = { ...headerAmounts(m), discountAmt: m.totals.discountAmt.toString(), roundOff: m.roundOff.toString() }
      if (kind === 'SALE_ORDER') {
        const order = await tx.saleOrder.create({
          data: {
            businessId, partyId, number: orderNo.get(d.txnId)!, date, expectedDate: d.dueDate ? utc(d.dueDate) : null,
            status: 'OPEN', isGst: m.isGst, isInterState: m.interState, notes: d.description || null, ...amounts, lines: { create: lineRows(m, true) },
          },
        })
        // The invoice raised from it carries the link; the app derives fulfilled quantities and status from it
        const billed = linkedFrom(d.txnId).filter((t) => maps.invoices.has(t) && typeOf.get(t) === 1)
        for (const t of billed) await tx.invoice.updateMany({ where: { id: maps.invoices.get(t)!, businessId }, data: { saleOrderId: order.id } })
        await recalcSaleOrder(tx, order.id)
        if (orderStatusOf(d.status) === 'CLOSED') await tx.saleOrder.update({ where: { id: order.id }, data: { status: 'CLOSED' } })
        maps.saleOrders.set(d.txnId, order.id)
        await remember(tx, 'SALE_ORDER', d.txnId, order.id)
        bump('saleOrders')
        continue
      }
      const est = await tx.estimate.create({
        data: {
          businessId, partyId, number: estimateNo.get(d.txnId)!, date, validUntil: d.dueDate ? utc(d.dueDate) : null, kind,
          status: estimateStatus(d.status), isGst: m.isGst, isInterState: m.interState, notes: d.description || null, ...amounts,
          lines: { create: lineRows(m, true) },
        },
      })
      maps.estimates.set(d.txnId, est.id)
      await remember(tx, 'ESTIMATE', d.txnId, est.id)
      bump(kind === 'PROFORMA' ? 'proformas' : 'estimates')
    }
  })

  // ---------- 6. links and counters ----------
  await db.$transaction(async (tx) => {
    // A credit note that names the invoice it returns (and that invoice is the same customer's) keeps the link
    const byNumber = new Map([...invoiceNo].map(([txn, n]) => [n, txn]))
    for (const cn of model.creditNotes) {
      const ref = cn.returnRefNumber
      const invTxn = ref ? byNumber.get(ref) : undefined
      const cnId = maps.creditNotes.get(cn.txnId)
      const inv = invTxn === undefined ? null : [...model.sales].find((s) => s.txnId === invTxn)
      if (cnId && inv && inv.partyId === cn.partyId && maps.invoices.has(inv.txnId)) {
        const linked = await tx.creditNote.updateMany({ where: { id: cnId, businessId, invoiceId: null }, data: { invoiceId: maps.invoices.get(inv.txnId)! } })
        if (linked.count > 0) bump('creditNoteLinks', linked.count)
      }
    }

    // The app's next numbers continue after the legacy ones, so a new document can never clash
    const bumpCounter = async (series: string, docs: HistoryDoc[]) => {
      const perFy = new Map<string, number>()
      for (const d of docs) {
        const seq = legacySequence(d)
        if (seq === null) continue
        const fy = fyCode(utc(d.date))
        perFy.set(fy, Math.max(perFy.get(fy) ?? 0, seq))
      }
      for (const [fy, seq] of perFy) {
        const where = { businessId_series_fy: { businessId, series, fy } }
        const row = await tx.documentCounter.findUnique({ where })
        if (!row) await tx.documentCounter.create({ data: { businessId, series, fy, next: seq } })
        else if (row.next < seq) await tx.documentCounter.update({ where, data: { next: seq } })
      }
    }
    const sales = [...model.sales, ...model.cancelledSales]
    await bumpCounter('INVOICE', sales)
    await bumpCounter('NONGST', sales)
    await bumpCounter('CREDIT_NOTE', model.creditNotes)
    const next = nextEstimateCounter(business.estimatePrefix, model.estimates)
    if (next !== null) await tx.business.updateMany({ where: { id: businessId, nextEstimateNo: { lt: next } }, data: { nextEstimateNo: next } })
  }, TX_OPTIONS)

  await progress('finish', totalDocs, totalDocs)

  const counts = Object.entries(created).map(([k, v]) => `${k} ${v}`).join(', ')
  await audit({
    businessId, userId: options.userId, action: 'vyapar.history', entity: 'Business', entityId: businessId,
    summary: `Vyapar history import (documents and masters): ${counts || 'nothing new'}${resumed ? ' [resumed]' : ''}`,
  })

  return { created, alreadyThere, issues, maps }
}
