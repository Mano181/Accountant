'use server'

import Decimal from 'decimal.js'
import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/db'
import { audit } from '@/lib/audit'
import { requireOwnerBusiness } from '@/lib/roles'
import { periodLockError } from '@/lib/period'
import { postSource } from '@/lib/ledger'
import { moveStock } from '@/lib/stock'
import { insertItemWithOpening } from '@/lib/item-create'
import { itemSchema } from '@/lib/schemas/item'
import { partySchema } from '@/lib/schemas/party'
import { buildPlan, type Plan, type PlanItem, type PlanParty } from '@/lib/vyapar-plan'
import { todayISTString } from '@/lib/dates'
import { VYB_MAX_UPLOAD, VyaparBackupError } from '@/lib/vyapar-backup'
import { formatCutoverSummary, vyaparFileError, type CutoverFigures } from '@/lib/vyapar-import'
import type { SkippedRow } from '@/lib/item-import'
import { readVyaparHistory } from '@/lib/vyapar-history-read'
import { HistoryImportRefused, importHistory } from '@/lib/vyapar-history'
import { importHistoryMoney } from '@/lib/vyapar-history-money'

export interface BackupInfo {
  firmName: string
  rangeFrom: string | null
  rangeTo: string | null
  modifiedOn: string | null
  /** Days between the backup's last change and today (IST). */
  daysOld: number | null
  customers: number
  suppliers: number
  both: number
  itemsNoCost: number
  vyaparStockValue: string
  skippedCounts: { inactiveParties: number; inactiveItems: number; services: number; nonParties: number }
  /** Opening balances at the start of Vyapar's financial year, shown only as a hint. */
  cashOpening: string
  banks: { name: string; opening: string }[]
  loans: { name: string; opening: string }[]
}

export interface PreviewState {
  status: 'idle' | 'error' | 'preview'
  message?: string
  parties?: PlanParty[]
  items?: PlanItem[]
  skipped?: SkippedRow[]
  warnings?: string[]
  partyTotals?: { receivable: string; payable: string; count: number; declaredReceivable: string | null; declaredPayable: string | null }
  backup?: BackupInfo
  stockTotals?: { count: number; qty: string; negativeCount: number; zeroCount: number; value: string | null; declaredQty: string | null }
}

export interface ImportResult {
  status: 'idle' | 'error' | 'done'
  message?: string
  parties?: { created: number; updated: number; skipped: number }
  items?: { created: number; updated: number; skipped: number }
  accounts?: { created: number; updated: number }
  figures?: CutoverFigures
}

async function readFile(formData: FormData, field: string): Promise<{ buf: Buffer | null; error?: string }> {
  const f = formData.get(field)
  if (!(f instanceof File) || f.size === 0) return { buf: null }
  const buf = Buffer.from(await f.arrayBuffer())
  const err = vyaparFileError(f.name, f.size, buf)
  return err ? { buf: null, error: `${field === 'partyFile' ? 'Party report' : 'Stock report'}: ${err}` } : { buf }
}

async function planFrom(businessId: string, formData: FormData): Promise<{ plan?: Plan; error?: string }> {
  const b = formData.get('backupFile')
  if (b instanceof File && b.size > 0) {
    if (b.size > VYB_MAX_UPLOAD) return { error: 'Vyapar backup: that file is over 10 MB.' }
    try {
      return { plan: await buildPlan(businessId, { backup: Buffer.from(await b.arrayBuffer()) }) }
    } catch (e) {
      if (e instanceof VyaparBackupError) return { error: `Vyapar backup: ${e.message}` }
      return { error: 'Could not read the backup file.' }
    }
  }
  const [p, s] = [await readFile(formData, 'partyFile'), await readFile(formData, 'stockFile')]
  if (p.error || s.error) return { error: p.error ?? s.error }
  if (!p.buf && !s.buf) return { error: 'Choose at least one of the two reports.' }
  try {
    return { plan: await buildPlan(businessId, { party: p.buf, stock: s.buf }) }
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Could not read the files.' }
  }
}

/** Step 1: read the reports and show what would happen. Writes nothing and keeps no file. */
export async function previewVyaparAction(_prev: PreviewState, formData: FormData): Promise<PreviewState> {
  const { business } = await requireOwnerBusiness()
  const { plan, error } = await planFrom(business.id, formData)
  if (!plan) return { status: 'error', message: error }
  const pp = plan.partyParse, sp = plan.stockParse
  const bk = plan.backup
  return {
    status: 'preview',
    parties: plan.parties,
    items: plan.items,
    skipped: [...(pp?.skipped ?? []), ...(sp?.skipped ?? [])],
    warnings: [...(pp?.warnings ?? []), ...(sp?.warnings ?? [])],
    partyTotals: pp ? { ...pp.totals, declaredReceivable: pp.declared?.receivable ?? null, declaredPayable: pp.declared?.payable ?? null } : undefined,
    backup: bk ? {
      firmName: bk.firmName,
      rangeFrom: bk.backupRange?.from ?? null,
      rangeTo: bk.backupRange?.to ?? null,
      modifiedOn: bk.modifiedOn,
      daysOld: bk.modifiedOn ? Math.max(0, Math.round((Date.parse(todayISTString()) - Date.parse(bk.modifiedOn)) / 86_400_000)) : null,
      customers: bk.totals.parties.customers, suppliers: bk.totals.parties.suppliers, both: bk.totals.parties.both,
      itemsNoCost: bk.totals.items.noCostCount, vyaparStockValue: bk.totals.vyaparStockValue,
      skippedCounts: bk.skippedCounts, cashOpening: bk.accounts.cashOpening, banks: bk.accounts.banks, loans: bk.loans,
    } : undefined,
    stockTotals: sp ? { ...sp.totals, declaredQty: sp.declared?.qty ?? null } : undefined,
  }
}

const jsonList = (v: FormDataEntryValue | null): number[] => {
  try {
    const a = JSON.parse(String(v ?? '[]'))
    return Array.isArray(a) ? a.filter((n) => Number.isInteger(n)) : []
  } catch { return [] }
}

interface AccountInput { id?: string; name?: string; type?: string; amount?: string }

/** Step 2: the owner confirmed. The files are read again here, so nothing the browser sends can change an amount. */
export async function importVyaparAction(_prev: ImportResult, formData: FormData): Promise<ImportResult> {
  const { business, userId, role } = await requireOwnerBusiness()

  const cutText = String(formData.get('cutOver') ?? '')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cutText) || Number.isNaN(Date.parse(cutText))) return { status: 'error', message: 'Choose the cut-over date.' }
  const cutOver = new Date(`${cutText}T00:00:00Z`)
  const lock = periodLockError(business, cutOver)
  if (lock) return { status: 'error', message: lock }

  const { plan, error } = await planFrom(business.id, formData)
  if (!plan) return { status: 'error', message: error }

  const update = formData.get('existingMode') === 'update'
  const skipParties = new Set(jsonList(formData.get('skipParties')))
  const skipItems = new Set(jsonList(formData.get('skipItems')))
  const skipZeroParties = formData.get('skipZeroParties') === '1'
  const skipZeroItems = formData.get('skipZeroItems') === '1'

  let accountInputs: AccountInput[] = []
  try {
    const a = JSON.parse(String(formData.get('accounts') ?? '[]'))
    if (Array.isArray(a)) accountInputs = a
  } catch { /* none */ }
  const typed = accountInputs
    .map((a) => ({ ...a, amount: String(a.amount ?? '').replace(/,/g, '').trim() }))
    .filter((a) => a.amount !== '')
  for (const a of typed) {
    if (!/^\d+(\.\d{1,2})?$/.test(a.amount)) return { status: 'error', message: `"${a.amount}" is not a valid cash or bank amount (use a positive number with up to 2 decimals).` }
  }

  const result: ImportResult = { status: 'done', parties: { created: 0, updated: 0, skipped: 0 }, items: { created: 0, updated: 0, skipped: 0 }, accounts: { created: 0, updated: 0 } }

  // Parties: one transaction. Openings are undated: they count from the start of the books.
  if (plan.partyParse) {
    await prisma.$transaction(async (tx) => {
      for (const p of plan.parties) {
        const r = result.parties!
        if (p.duplicate || skipParties.has(p.row) || (skipZeroParties && p.direction === 'NONE')) { r.skipped++; continue }
        if (p.existing) {
          if (!update || p.conflict || new Decimal(p.existing.openingBalance).equals(p.amount)) { r.skipped++; continue }
          await tx.party.updateMany({ where: { id: p.existing.id, businessId: business.id }, data: { openingBalance: p.amount } })
          await postSource(tx, business.id, 'PARTY_OPEN', p.existing.id)
          r.updated++
          continue
        }
        const d = partySchema.parse({
          type: p.type, name: p.name, phone: p.phone, email: p.email, gstin: p.gstin, stateCode: p.stateCode,
          billingAddress: p.address, openingBalance: p.amount, creditLimit: p.creditLimit,
        })
        const created = await tx.party.create({
          data: {
            businessId: business.id, type: d.type, name: d.name, phone: d.phone ?? null, email: d.email ?? null,
            gstin: d.gstin ?? null, stateCode: d.stateCode ?? null, billingAddress: d.billingAddress ?? null,
            openingBalance: String(d.openingBalance), priceLevel: 'RETAIL',
            creditLimit: d.creditLimit != null ? String(d.creditLimit) : null,
          },
        })
        await postSource(tx, business.id, 'PARTY_OPEN', created.id)
        r.created++
      }
    }, { timeout: 120_000 })
  }

  // Items: one transaction. Opening stock is dated on the cut-over date and valued at the cost given.
  if (plan.stockParse) {
    await prisma.$transaction(async (tx) => {
      for (const it of plan.items) {
        const r = result.items!
        if (it.defaultSkip || skipItems.has(it.row) || (skipZeroItems && new Decimal(it.qty).isZero())) { r.skipped++; continue }
        if (it.existing) {
          const found = await tx.item.findFirst({ where: { id: it.existing.id, businessId: business.id } })
          if (!update || !found || new Decimal(it.fileQty).isNegative()) { r.skipped++; continue }
          const delta = new Decimal(it.qty).minus(found.stockQty.toString()).toDecimalPlaces(3)
          if (delta.isZero()) { r.skipped++; continue }
          if (it.cost && found.avgCost == null && found.purchasePrice == null) {
            await tx.item.update({ where: { id: found.id }, data: { purchasePrice: it.cost, avgCost: it.cost } })
          }
          await moveStock(tx, { businessId: business.id, itemId: found.id, qtyDelta: delta, date: cutOver, reason: 'ADJUSTMENT', refType: 'ADJUSTMENT' })
          r.updated++
          continue
        }
        const d = itemSchema.parse({
          name: it.name, unit: it.unit, salePrice: it.salePrice, category: it.category, hsnCode: it.hsn,
          purchasePrice: it.cost, openingStock: it.qty, lowStockAt: it.lowStockAt ?? '',
          wholesalePrice: it.wholesalePrice ?? '', gstRatePct: it.gstRatePct ?? '0',
        })
        await insertItemWithOpening(tx, business.id, d, role, cutOver)
        r.created++
      }
    }, { timeout: 300_000 })
  }

  // Cash and bank: one transaction, same two steps as the Accounts page (write the opening, post MONEY_OPEN).
  if (typed.length > 0) {
    const bad = await prisma.$transaction(async (tx) => {
      for (const a of typed) {
        if (a.id) {
          const acc = await tx.moneyAccount.findFirst({ where: { id: a.id, businessId: business.id } })
          if (!acc) continue
          await tx.moneyAccount.update({ where: { id: acc.id }, data: { openingBalance: a.amount } })
          await postSource(tx, business.id, 'MONEY_OPEN', acc.id)
          result.accounts!.updated++
        } else {
          const name = String(a.name ?? '').trim().slice(0, 60)
          if (!name) return 'Give each new account a name.'
          const clash = await tx.moneyAccount.findUnique({ where: { businessId_name: { businessId: business.id, name } } })
          if (clash) return `You already have an account called ${name}.`
          const created = await tx.moneyAccount.create({
            data: { businessId: business.id, name, type: a.type === 'CASH' ? 'CASH' : 'BANK', openingBalance: a.amount },
          })
          await postSource(tx, business.id, 'MONEY_OPEN', created.id)
          result.accounts!.created++
        }
      }
      return null
    })
    if (bad) return { status: 'error', message: `${bad} Parties and items were already imported; run it again after fixing this.` }
  }

  const stockTyped = String(formData.get('vyaparStockValue') ?? '').replace(/,/g, '').trim()
  const cashBank = typed.reduce((t, a) => t.plus(a.amount), new Decimal(0))
  result.figures = {
    date: cutText,
    receivable: plan.partyParse?.totals.receivable ?? null,
    payable: plan.partyParse?.totals.payable ?? null,
    stockValue: /^\d+(\.\d+)?$/.test(stockTyped) ? new Decimal(stockTyped).toFixed(2) : plan.backup?.totals.vyaparStockValue ?? plan.stockParse?.totals.value ?? null,
    cashBank: typed.length > 0 ? cashBank.toFixed(2) : null,
  }
  const pr = result.parties!, ir = result.items!, ar = result.accounts!
  await audit({
    businessId: business.id,
    userId,
    action: 'vyapar.import',
    entity: 'Business',
    entityId: business.id,
    summary: formatCutoverSummary(
      result.figures,
      `parties ${pr.created} new/${pr.updated} updated/${pr.skipped} skipped, items ${ir.created} new/${ir.updated} updated/${ir.skipped} skipped, accounts ${ar.created} new/${ar.updated} set, source ${plan.backup ? 'vyb' : 'reports'}`,
    ),
  })
  for (const p of ['/parties', '/items', '/accounts', '/settings/vyapar-import']) revalidatePath(p)
  return result
}

export interface HistoryImportState {
  status: 'idle' | 'error' | 'done'
  message?: string
  /** Rows written, by kind. */
  created?: Record<string, number>
  /** Rows an earlier, interrupted run had already written. */
  alreadyThere?: number
  /** Counts of anything that could not be represented exactly, by code. */
  issues?: Record<string, number>
  /** Rupee totals behind some issue codes, such as the netting links that were not imported. */
  issueAmounts?: Record<string, string>
}

/**
 * Full-history import: masters, documents, payments, notes, expenses, loans, adjustments and the stock revaluation. Owner only;
 * the backup is read again here and written into the current business, which must be empty or the resume of an interrupted run.
 */
export async function importHistoryAction(_prev: HistoryImportState, formData: FormData): Promise<HistoryImportState> {
  const { business, userId } = await requireOwnerBusiness()
  const f = formData.get('backupFile')
  if (!(f instanceof File) || f.size === 0) return { status: 'error', message: 'Choose the Vyapar backup file.' }
  if (f.size > VYB_MAX_UPLOAD) return { status: 'error', message: 'Vyapar backup: that file is over 10 MB.' }
  try {
    const model = await readVyaparHistory(new Uint8Array(await f.arrayBuffer()))
    const r = await importHistory(prisma, business.id, model, { userId })
    const money = await importHistoryMoney(prisma, business.id, model, r.maps, { userId })
    for (const p of ['/parties', '/items', '/invoices', '/purchases', '/credit-notes', '/debit-notes', '/estimates', '/sale-orders', '/delivery-challans', '/accounts']) revalidatePath(p)
    return {
      status: 'done', created: { ...r.created, ...money.created }, alreadyThere: r.alreadyThere + money.alreadyThere,
      issues: { ...r.issues, ...money.issues }, issueAmounts: money.issueAmounts,
    }
  } catch (e) {
    if (e instanceof VyaparBackupError || e instanceof HistoryImportRefused) return { status: 'error', message: e.message }
    console.error('vyapar history import failed', e instanceof Error ? e.message : 'unknown error')
    return { status: 'error', message: 'The import stopped part-way. Nothing is lost: run it again and it continues where it stopped.' }
  }
}
