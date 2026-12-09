import Decimal from 'decimal.js'
import type { PrismaClient } from '@prisma/client'
import { audit } from './audit'
import { money } from './gst'
import { todayISTString } from './dates'
import { stateOf } from './vyapar-import'
import { HistoryImportRefused, historyGuardError, importHistory, type HistoryIdMaps, type HistoryProgress } from './vyapar-history'
import { importHistoryMoney } from './vyapar-history-money'
import { mapDocument, type MapContext } from './vyapar-history-map'
import { planLinks } from './vyapar-history-money-plan'
import { reconcileHistory, type CheckReport } from './vyapar-history-check'
import type { HistoryDoc, VyaparHistory } from './vyapar-history-read'

/**
 * Running a full Vyapar history import in steps the browser drives, and what the screens show about it.
 *
 * `importHistory` and `importHistoryMoney` commit in chunks and skip whatever `VyaparImportMap` already holds, so a step
 * is just "run them until the time budget is spent": the progress callback throws `StepPause` after a chunk commits once
 * the deadline has passed, and the next call carries on from the map. Nothing else is stored between steps: three marker
 * rows of kind `RUN` in the same map record the owner's options and which half has finished. The backup itself is never
 * stored; the browser keeps the file and sends it with each step (about 1 MB; the Server Action limit is 11 MB).
 */

const D0 = new Decimal(0)
const D = (v: Decimal.Value) => new Decimal(v)

// ---------- options and markers ----------

export interface RunOptions { spreadAdvances: boolean; zeroTaxAsNonGst: boolean; matchVyaparStockValue: boolean }
export const DEFAULT_RUN_OPTIONS: RunOptions = { spreadAdvances: true, zeroTaxAsNonGst: true, matchVyaparStockValue: true }

export const encodeRunOptions = (o: RunOptions) => `spread=${o.spreadAdvances ? 1 : 0};nonGst=${o.zeroTaxAsNonGst ? 1 : 0};reval=${o.matchVyaparStockValue ? 1 : 0}`
export function decodeRunOptions(s: string | null | undefined): RunOptions {
  if (!s) return { ...DEFAULT_RUN_OPTIONS }
  const flag = (k: string, d: boolean) => { const m = s.match(new RegExp(`${k}=([01])`)); return m ? m[1] === '1' : d }
  return { spreadAdvances: flag('spread', true), zeroTaxAsNonGst: flag('nonGst', true), matchVyaparStockValue: flag('reval', true) }
}

// ---------- progress ----------

export class StepPause extends Error {}

/** Phases in the order they run, with a weight for the progress bar (documents take most of the time). */
const PHASES: { phase: HistoryProgress['phase']; label: string; weight: number }[] = [
  { phase: 'parties', label: 'Customers and suppliers', weight: 2 },
  { phase: 'items', label: 'Items and opening stock', weight: 4 },
  { phase: 'accounts', label: 'Cash account', weight: 0.5 },
  { phase: 'documents', label: 'Invoices, purchases, returns, estimates and orders', weight: 40 },
  { phase: 'finish', label: 'Numbering', weight: 0.5 },
  { phase: 'payments', label: 'Payments', weight: 15 },
  { phase: 'notes', label: 'Credit and debit note applications', weight: 2 },
  { phase: 'advances', label: 'Spreading advances', weight: 8 },
  { phase: 'expenses', label: 'Expenses', weight: 4 },
  { phase: 'loans', label: 'Loans', weight: 1 },
  { phase: 'adjustments', label: 'Cash adjustments', weight: 0.5 },
  { phase: 'revaluation', label: 'Stock value to match Vyapar', weight: 8 },
  { phase: 'ledger', label: 'Checking the books', weight: 5 },
]
export const phaseLabel = (p: string) => PHASES.find((x) => x.phase === p)?.label ?? p

/** Share of the whole import done, 0 to 100, from the latest progress report. Phases that run twice (payments) only move it forward. */
export function overallPercent(p: { phase: string; done: number; total: number } | null): number {
  if (!p) return 0
  const idx = PHASES.findIndex((x) => x.phase === p.phase)
  if (idx < 0) return 0
  const all = PHASES.reduce((t, x) => t + x.weight, 0)
  const before = PHASES.slice(0, idx).reduce((t, x) => t + x.weight, 0)
  const within = p.total > 0 ? Math.min(1, p.done / p.total) : 1
  return Math.min(100, Math.round(((before + PHASES[idx].weight * within) / all) * 100))
}

/**
 * A progress callback that records the latest report and, once `deadline` has passed, stops the run after the chunk that just
 * committed. `madeProgress` guards against pausing before this call wrote anything: a resumed run first passes over chunks
 * that are already done, and pausing there would repeat the same work forever.
 */
export function pausingProgress(deadline: number, now: () => number, sink: (p: HistoryProgress) => void, madeProgress: () => Promise<boolean> | boolean = () => true) {
  return async (p: HistoryProgress) => {
    sink(p)
    const last = p.phase === 'finish' || (p.phase === 'ledger' && p.done >= p.total)
    if (!last && now() > deadline && (await madeProgress())) throw new StepPause()
  }
}

// ---------- reading the state of a run ----------

export async function loadHistoryMaps(db: PrismaClient, businessId: string): Promise<HistoryIdMaps> {
  const maps: HistoryIdMaps = {
    parties: new Map(), items: new Map(), invoices: new Map(), purchases: new Map(), creditNotes: new Map(), debitNotes: new Map(),
    estimates: new Map(), saleOrders: new Map(), challans: new Map(), cashAccountId: null,
  }
  const of: Record<string, Map<number, string>> = {
    PARTY: maps.parties, ITEM: maps.items, INVOICE: maps.invoices, PURCHASE: maps.purchases, CREDIT_NOTE: maps.creditNotes,
    DEBIT_NOTE: maps.debitNotes, ESTIMATE: maps.estimates, SALE_ORDER: maps.saleOrders, CHALLAN: maps.challans,
  }
  for (const m of await db.vyaparImportMap.findMany({ where: { businessId, kind: { in: [...Object.keys(of), 'CASH'] } }, select: { kind: true, vyaparId: true, appId: true } })) {
    if (m.kind === 'CASH') maps.cashAccountId = m.appId
    else of[m.kind].set(Number(m.vyaparId), m.appId)
  }
  return maps
}

export interface RunState { started: boolean; options: RunOptions; documentsDone: boolean; moneyDone: boolean }

export async function runState(db: PrismaClient, businessId: string): Promise<RunState> {
  const rows = await db.vyaparImportMap.findMany({ where: { businessId, kind: 'RUN' }, select: { vyaparId: true, appId: true } })
  const get = (k: string) => rows.find((r) => r.vyaparId === k)
  return { started: !!get('options'), options: decodeRunOptions(get('options')?.appId), documentsDone: !!get('documents'), moneyDone: !!get('money') }
}

export interface StepResult {
  state: 'running' | 'imported'
  progress: { phase: string; label: string; done: number; total: number; percent: number } | null
}

export interface StepOptions {
  userId?: string | null
  /** Time to spend before pausing at the next chunk boundary. */
  budgetMs?: number
  now?: () => number
  /** Used only when the run has not started yet; afterwards the stored ones apply. */
  options?: RunOptions
}

/** Run one step: start the import if it has not started, then continue until the time budget is spent or the money half finishes. */
export async function runHistoryStep(db: PrismaClient, businessId: string, model: VyaparHistory, o: StepOptions = {}): Promise<StepResult> {
  const now = o.now ?? Date.now
  let state = await runState(db, businessId)
  if (!state.started) {
    const hasRows = await db.vyaparImportMap.count({ where: { businessId } })
    const refusal = hasRows === 0 ? await historyGuardError(db, businessId) : 'This business already has Vyapar rows but no recorded start.'
    if (refusal) throw new HistoryImportRefused(refusal)
    const options = o.options ?? DEFAULT_RUN_OPTIONS
    // Vyapar values stock first in, first out; set it before any stock moves so the replay reproduces its values
    if ((await db.stockLedger.count({ where: { businessId } })) === 0) await db.business.updateMany({ where: { id: businessId }, data: { stockValuation: 'FIFO' } })
    await db.vyaparImportMap.create({ data: { businessId, kind: 'RUN', vyaparId: 'options', appId: encodeRunOptions(options) } })
    await audit({
      businessId, userId: o.userId, action: 'vyapar.history.start', entity: 'Business', entityId: businessId,
      summary: `Vyapar full-history import started (${encodeRunOptions(options)})`,
    })
    state = { started: true, options, documentsDone: false, moneyDone: false }
  }
  if (state.moneyDone) return { state: 'imported', progress: { phase: 'ledger', label: phaseLabel('ledger'), done: 1, total: 1, percent: 100 } }

  let latest: HistoryProgress | null = null
  const rowsAtStart = await db.vyaparImportMap.count({ where: { businessId } })
  const hook = pausingProgress(now() + (o.budgetMs ?? 20_000), now, (p) => { latest = p }, async () => (await db.vyaparImportMap.count({ where: { businessId } })) > rowsAtStart)
  const report = (): StepResult['progress'] => (latest ? { ...latest, label: phaseLabel(latest.phase), percent: overallPercent(latest) } : null)
  try {
    if (!state.documentsDone) {
      await importHistory(db, businessId, model, { userId: o.userId, onProgress: hook, zeroTaxAsNonGst: state.options.zeroTaxAsNonGst })
      await db.vyaparImportMap.create({ data: { businessId, kind: 'RUN', vyaparId: 'documents', appId: 'done' } })
    }
    const maps = await loadHistoryMaps(db, businessId)
    await importHistoryMoney(db, businessId, model, maps, {
      userId: o.userId, onProgress: hook, spreadAdvances: state.options.spreadAdvances, matchVyaparStockValue: state.options.matchVyaparStockValue,
    })
    await db.vyaparImportMap.create({ data: { businessId, kind: 'RUN', vyaparId: 'money', appId: 'done' } })
    return { state: 'imported', progress: { phase: 'ledger', label: phaseLabel('ledger'), done: 1, total: 1, percent: 100 } }
  } catch (e) {
    if (e instanceof StepPause) return { state: 'running', progress: report() }
    throw e
  }
}

/** Compare the finished import with the backup (read-only), using the options the run started with. */
export async function reconcileRun(db: PrismaClient, businessId: string, model: VyaparHistory, spreadOverride?: boolean): Promise<CheckReport> {
  const st = await runState(db, businessId)
  return reconcileHistory(db, businessId, model, { spreadAdvances: spreadOverride ?? st.options.spreadAdvances })
}

export interface PreviewIssue { code: string; count: number; amount?: string }
export interface PreviewRow { key: string; label: string; count: number; total: string | null }
export interface HistoryPreview {
  firmName: string
  rangeFrom: string | null
  rangeTo: string | null
  /** Days from the last transaction in the file to today (IST); a stale backup misses what happened since. */
  daysOld: number | null
  rows: PreviewRow[]
  parties: { customers: number; suppliers: number; both: number }
  items: { count: number; skipped: number; stockValue: string }
  /** Sales that carry no tax: they become non-GST bills (owner decision 2). */
  zeroTaxSales: number
  issues: PreviewIssue[]
  /** The business's likely GST state, from where its sales are supplied. */
  suggestedState: string
}

/** The state most sales are supplied to (a business sells mostly at home), or '' when the file says nothing. */
export function inferStateCode(model: VyaparHistory): string {
  const n = new Map<string, number>()
  for (const d of model.sales) {
    const s = d.placeOfSupply ? stateOf(d.placeOfSupply) : ''
    if (s) n.set(s, (n.get(s) ?? 0) + 1)
  }
  return [...n.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0] ?? ''
}

const sum = <T>(xs: T[], f: (x: T) => Decimal.Value) => xs.reduce((t, x) => t.plus(f(x)), D0)

/** Everything the owner should see before anything is written: counts, totals and what cannot be carried over exactly. Pure. */
export function previewHistory(model: VyaparHistory, today: string = todayISTString()): HistoryPreview {
  const stateCode = inferStateCode(model)
  const ctx = (noItemsText: string): MapContext => ({
    businessState: stateCode, items: new Map(model.items.map((i) => [i.itemId, { name: i.name, hsn: i.hsn, unit: i.unit }])), noItemsText,
  })
  const c = ctx('(no items)')
  const codes = new Map<string, number>()
  const add = (code: string, by = 1) => codes.set(code, (codes.get(code) ?? 0) + by)
  let zeroTaxSales = 0
  const groups: HistoryDoc[][] = [model.sales, model.cancelledSales, model.purchases, model.creditNotes, model.debitNotes, model.estimates, model.proformas, model.saleOrders]
  groups.forEach((docs, gi) => {
    for (const d of docs) {
      const m = mapDocument(d, c)
      for (const code of new Set(m.issues)) add(code)
      if (gi === 0 && !m.isGst) zeroTaxSales++
      // Purchases, credit and debit notes have no discount field
      if (gi >= 2 && gi <= 4 && d.lines.some((l) => D(l.discountPercent).greaterThan(0) || D(l.discountAmount).greaterThan(0))) add('lineDiscountInRate')
    }
  })
  const plan = planLinks(model)
  for (const [k, v] of Object.entries(plan.issues)) add(k, v)
  if (plan.netting.count > 0) add('nettingLinkNotImported', plan.netting.count)
  const loanTypes = (t: number) => model.loanTxns.filter((x) => x.type === t).length
  if (loanTypes(41) > 0) add('loanFeeInferred', loanTypes(41))
  if (loanTypes(42) > 0) add('loanIncreaseInferred', loanTypes(42))
  if (model.cashAdjustments.length > 0) add('cashAdjustmentInferred', model.cashAdjustments.length)
  const partyWarnings = model.parties.filter((p) => p.warnings.length > 0).length
  if (partyWarnings > 0) add('partyWarning', partyWarnings)

  const doc = (key: string, label: string, docs: HistoryDoc[]): PreviewRow => ({ key, label, count: docs.length, total: sum(docs, (d) => d.total).toFixed(2) })
  const rows: PreviewRow[] = [
    doc('sales', 'Sales invoices', model.sales), doc('cancelledSales', 'Cancelled sales (kept, outside the totals)', model.cancelledSales), doc('purchases', 'Purchase bills', model.purchases),
    doc('creditNotes', 'Credit notes (sales returns)', model.creditNotes), doc('debitNotes', 'Debit notes (purchase returns)', model.debitNotes),
    doc('estimates', 'Estimates', model.estimates), doc('proformas', 'Proforma invoices', model.proformas), doc('saleOrders', 'Sale orders', model.saleOrders),
    { key: 'challans', label: 'Delivery challans', count: model.challans.length, total: null },
    { key: 'paymentsIn', label: 'Payments received', count: model.paymentsIn.length, total: sum(model.paymentsIn, (p) => p.amount).toFixed(2) },
    { key: 'paymentsOut', label: 'Payments made', count: model.paymentsOut.length, total: sum(model.paymentsOut, (p) => p.amount).toFixed(2) },
    { key: 'expenses', label: 'Expenses', count: model.expenses.length, total: sum(model.expenses, (e) => e.total).toFixed(2) },
    { key: 'loans', label: 'Loan accounts', count: model.loanAccounts.length, total: sum(model.loanAccounts, (a) => a.opening).toFixed(2) },
    { key: 'loanTxns', label: 'Loan entries (EMIs, fees, increases)', count: model.loanTxns.length, total: sum(model.loanTxns, (t) => D(t.principal).plus(t.interest)).toFixed(2) },
    { key: 'adjustments', label: 'Stock adjustments', count: model.adjustments.length, total: null },
    { key: 'cashAdjustments', label: 'Cash adjustments', count: model.cashAdjustments.length, total: sum(model.cashAdjustments, (a) => a.amount).toFixed(2) },
  ]
  const to = model.backupRange?.to ?? null
  return {
    firmName: model.firmName, rangeFrom: model.backupRange?.from ?? null, rangeTo: to,
    daysOld: to ? Math.max(0, Math.round((Date.parse(today) - Date.parse(to)) / 86_400_000)) : null,
    rows,
    parties: { customers: model.parties.filter((p) => p.type === 'CUSTOMER').length, suppliers: model.parties.filter((p) => p.type === 'SUPPLIER').length, both: model.parties.filter((p) => p.type === 'BOTH').length },
    items: { count: model.items.length, skipped: model.skippedItems.length, stockValue: sum(model.items, (i) => i.fileValue).toFixed(2) },
    zeroTaxSales,
    issues: [...codes.entries()].sort((a, b) => b[1] - a[1]).map(([code, count]) => ({ code, count, ...(code === 'nettingLinkNotImported' ? { amount: money(plan.netting.amount).toFixed(2) } : {}) })),
    suggestedState: stateCode,
  }
}
