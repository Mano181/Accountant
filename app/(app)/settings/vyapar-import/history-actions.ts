'use server'

import { cookies } from 'next/headers'
import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/db'
import { audit } from '@/lib/audit'
import { requireOwnerBusiness } from '@/lib/roles'
import { ACTIVE_BUSINESS_COOKIE } from '@/lib/tenant'
import { createBusinessForOwner } from '@/lib/business-create'
import { STATE_CODES } from '@/lib/states'
import { VYB_MAX_UPLOAD, VyaparBackupError } from '@/lib/vyapar-backup'
import { readVyaparHistory, type VyaparHistory } from '@/lib/vyapar-history-read'
import { HistoryImportRefused, historyGuardError } from '@/lib/vyapar-history'
import type { CheckReport } from '@/lib/vyapar-history-check'
import { previewHistory, reconcileRun, runHistoryStep, runState, type HistoryPreview, type RunOptions, type StepResult } from '@/lib/vyapar-history-run'

/**
 * The server half of the "Full history" import screen. The browser holds the backup and sends it with every call (about 1 MB,
 * well inside the 11 MB Server Action limit); nothing is stored. A call never trusts the browser about what is safe to do:
 * the target must be a business the user owns, and the importer's own guard decides whether it is empty.
 */

export interface BusinessChoice { id: string; name: string }
export interface HistoryPreviewState {
  status: 'idle' | 'error' | 'preview'
  message?: string
  preview?: HistoryPreview
  /** Owned businesses the importer would accept (nothing in them). */
  emptyBusinesses?: BusinessChoice[]
  /** Owned businesses where an earlier full-history import stopped part-way. */
  unfinished?: BusinessChoice[]
}
export interface HistoryStartState { status: 'idle' | 'error' | 'started'; message?: string; businessId?: string; businessName?: string }
export interface HistoryStepState {
  status: 'idle' | 'error' | 'running' | 'imported'
  message?: string
  progress?: StepResult['progress']
}
export interface HistoryFinishState {
  status: 'idle' | 'error' | 'done'
  message?: string
  report?: CheckReport
  businessId?: string
  businessName?: string
  /** True when the active business was switched to the imported one. */
  switched?: boolean
}
export interface HistoryCheckState { status: 'idle' | 'error' | 'done'; message?: string; report?: CheckReport; preview?: HistoryPreview }

async function readModel(formData: FormData): Promise<{ model?: VyaparHistory; error?: string }> {
  const f = formData.get('backupFile')
  if (!(f instanceof File) || f.size === 0) return { error: 'Choose the Vyapar backup file.' }
  if (f.size > VYB_MAX_UPLOAD) return { error: 'Vyapar backup: that file is over 10 MB.' }
  try {
    return { model: await readVyaparHistory(new Uint8Array(await f.arrayBuffer())) }
  } catch (e) {
    if (e instanceof VyaparBackupError) return { error: `Vyapar backup: ${e.message}` }
    return { error: 'Could not read the backup file.' }
  }
}

const flag = (v: FormDataEntryValue | null, d = true) => (v === null ? d : v === '1')
const optionsFrom = (formData: FormData): RunOptions => ({
  spreadAdvances: flag(formData.get('spread')), zeroTaxAsNonGst: flag(formData.get('nonGst')), matchVyaparStockValue: flag(formData.get('reval')),
})

/** A business the signed-in user owns (not merely the active one), or null. */
async function ownedBusiness(userId: string | null, businessId: string) {
  if (!userId || !businessId) return null
  const m = await prisma.membership.findFirst({ where: { userId, businessId, role: 'OWNER' }, include: { business: { select: { id: true, name: true } } } })
  return m?.business ?? null
}

async function describeBusinesses(userId: string) {
  const owned = await prisma.membership.findMany({ where: { userId, role: 'OWNER' }, include: { business: { select: { id: true, name: true } } }, orderBy: { business: { createdAt: 'asc' } } })
  const empty: BusinessChoice[] = [], unfinished: BusinessChoice[] = []
  for (const { business: b } of owned) {
    const st = await runState(prisma, b.id)
    if (st.started) { if (!st.moneyDone) unfinished.push(b); continue }
    const rows = await prisma.vyaparImportMap.count({ where: { businessId: b.id } })
    if (rows === 0 && (await historyGuardError(prisma, b.id)) === null) empty.push(b)
  }
  return { empty, unfinished }
}

/** Step 1: read the backup and say what is in it. Writes nothing and keeps no file. */
export async function previewHistoryAction(_prev: HistoryPreviewState, formData: FormData): Promise<HistoryPreviewState> {
  const { userId } = await requireOwnerBusiness()
  const { model, error } = await readModel(formData)
  if (!model) return { status: 'error', message: error }
  const { empty, unfinished } = userId ? await describeBusinesses(userId) : { empty: [], unfinished: [] }
  return { status: 'preview', preview: previewHistory(model), emptyBusinesses: empty, unfinished }
}

/** Step 2: the owner confirmed. Create the new business (or accept an empty or unfinished one). Nothing is imported yet. */
export async function startHistoryImportAction(_prev: HistoryStartState, formData: FormData): Promise<HistoryStartState> {
  const { userId } = await requireOwnerBusiness()
  if (!userId) return { status: 'error', message: 'Sign in again.' }
  if (formData.get('confirm') !== '1') return { status: 'error', message: 'Tick the box to confirm that this goes into a new or empty business.' }
  const { model, error } = await readModel(formData)
  if (!model) return { status: 'error', message: error }

  if (formData.get('target') === 'existing') {
    const business = await ownedBusiness(userId, String(formData.get('businessId') ?? ''))
    if (!business) return { status: 'error', message: 'Choose one of your own businesses.' }
    const st = await runState(prisma, business.id)
    const refusal = st.started ? (st.moneyDone ? 'That import already finished.' : null) : await historyGuardError(prisma, business.id)
    if (refusal) return { status: 'error', message: refusal }
    return { status: 'started', businessId: business.id, businessName: business.name }
  }

  const name = String(formData.get('name') ?? '').trim().slice(0, 150) || model.firmName.trim().slice(0, 150)
  if (!name) return { status: 'error', message: 'Give the new business a name.' }
  const stateCode = String(formData.get('stateCode') ?? '')
  if (!STATE_CODES.includes(stateCode)) return { status: 'error', message: 'Choose the state of your business.' }
  const business = await createBusinessForOwner(userId, { name, stateCode })
  await audit({
    businessId: business.id, userId, action: 'business.create', entity: 'Business', entityId: business.id,
    summary: 'Business created for a Vyapar full-history import',
  })
  return { status: 'started', businessId: business.id, businessName: business.name }
}

/** Step 3, repeated by the browser until it says "imported": run for about 20 seconds, then report progress. A repeat never duplicates. */
export async function historyStepAction(_prev: HistoryStepState, formData: FormData): Promise<HistoryStepState> {
  const { userId } = await requireOwnerBusiness()
  const business = await ownedBusiness(userId, String(formData.get('businessId') ?? ''))
  if (!business) return { status: 'error', message: 'Choose one of your own businesses.' }
  const { model, error } = await readModel(formData)
  if (!model) return { status: 'error', message: error }
  try {
    const r = await runHistoryStep(prisma, business.id, model, { userId, options: optionsFrom(formData) })
    return { status: r.state, progress: r.progress }
  } catch (e) {
    if (e instanceof HistoryImportRefused) return { status: 'error', message: e.message }
    console.error('vyapar history step failed', e instanceof Error ? e.name : 'unknown error')
    return { status: 'error', message: 'The import stopped part-way. Nothing is lost: press Resume and it continues where it stopped.' }
  }
}

/** Step 4: reconcile with the backup, then make the new business the active one. */
export async function historyFinishAction(_prev: HistoryFinishState, formData: FormData): Promise<HistoryFinishState> {
  const { userId, business: active } = await requireOwnerBusiness()
  const business = await ownedBusiness(userId, String(formData.get('businessId') ?? ''))
  if (!business) return { status: 'error', message: 'Choose one of your own businesses.' }
  const st = await runState(prisma, business.id)
  if (!st.moneyDone) return { status: 'error', message: 'The import has not finished yet. Press Resume.' }
  const { model, error } = await readModel(formData)
  if (!model) return { status: 'error', message: error }
  const report = await reconcileRun(prisma, business.id, model)
  const switched = active.id !== business.id
  if (switched) {
    const jar = await cookies()
    jar.set(ACTIVE_BUSINESS_COOKIE, business.id, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 60 * 60 * 24 * 365 })
  }
  await audit({
    businessId: business.id, userId, action: 'vyapar.history.finish', entity: 'Business', entityId: business.id,
    summary: `Vyapar full-history import finished: ${report.ok} checks match, ${report.diff} differ, ${report.info} to confirm${switched ? '; made the active business' : ''}`,
  })
  for (const p of ['/', '/parties', '/items', '/invoices', '/purchases', '/credit-notes', '/debit-notes', '/estimates', '/sale-orders', '/delivery-challans', '/accounts', '/settings/vyapar-import']) revalidatePath(p)
  return { status: 'done', report, businessId: business.id, businessName: business.name, switched }
}

/** Compare the current business with the same backup again. Read-only: nothing is written. */
export async function checkHistoryAction(_prev: HistoryCheckState, formData: FormData): Promise<HistoryCheckState> {
  const { business } = await requireOwnerBusiness()
  const st = await runState(prisma, business.id)
  if (!st.started) return { status: 'error', message: 'This business was not created by a full-history Vyapar import.' }
  const { model, error } = await readModel(formData)
  if (!model) return { status: 'error', message: error }
  const spread = formData.get('spread') === null ? undefined : flag(formData.get('spread'))
  return { status: 'done', report: await reconcileRun(prisma, business.id, model, spread), preview: previewHistory(model) }
}
