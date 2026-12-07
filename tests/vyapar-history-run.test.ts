import 'dotenv/config'
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { makeHistoryVyb, HISTORY_EXPECTED } from './vyb-history-fixture'

vi.mock('next/cache', () => ({ revalidatePath: () => {}, revalidateTag: () => {} }))
vi.mock('next/navigation', () => ({
  redirect: () => { throw new Error('NEXT_REDIRECT') },
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
}))
const cookieSets: { name: string; value: string }[] = []
vi.mock('next/headers', () => ({
  cookies: async () => ({ set: (name: string, value: string) => { cookieSets.push({ name, value }) }, get: () => undefined }),
}))

const ctx = { userId: '', businessId: '', role: 'OWNER' as 'OWNER' | 'STAFF' }
vi.mock('@/lib/tenant', () => ({
  ACTIVE_BUSINESS_COOKIE: 'activeBusinessId',
  requireBusiness: async () => ({
    userId: ctx.userId, role: ctx.role,
    business: { id: ctx.businessId, name: 'VR Active', stateCode: '34', invoicePrefix: 'INV-', nonGstPrefix: 'BOS-', lockedThrough: null },
  }),
}))

const { prisma } = await import('@/lib/db')
const act = await import('@/app/(app)/settings/vyapar-import/history-actions')
const { runHistoryStep, runState, reconcileRun } = await import('@/lib/vyapar-history-run')
const { readVyaparHistory } = await import('@/lib/vyapar-history-read')

async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try { return await fn() } catch (e) { if (e instanceof Error && e.message === 'NEXT_REDIRECT') return undefined; throw e }
}
const form = (bytes: Uint8Array, extra: Record<string, string> = {}) => {
  const f = new FormData()
  f.set('backupFile', new File([new Uint8Array(bytes)], 'x.vyb'))
  for (const [k, v] of Object.entries(extra)) f.set(k, v)
  return f
}

let vyb: Uint8Array
let userA = '', userB = '', activeId = '', foreignId = '', dirtyId = ''
const businessIds: string[] = []
const userIds: string[] = []
const mkUser = async (email: string) => { const u = await prisma.user.create({ data: { email, name: 'Test', passwordHash: 'x' } }); userIds.push(u.id); return u.id }
const mkBiz = async (name: string, owner: string, withParty = false) => {
  const b = await prisma.business.create({ data: { name, stateCode: '34', memberships: { create: { userId: owner, role: 'OWNER' } }, ...(withParty ? { parties: { create: { name: 'Existing', type: 'CUSTOMER' } } } : {}) } })
  businessIds.push(b.id)
  return b.id
}

beforeAll(async () => {
  vyb = await makeHistoryVyb()
  const stamp = Date.now()
  userA = await mkUser(`vr-a-${stamp}@example.com`); userB = await mkUser(`vr-b-${stamp}@example.com`)
  activeId = await mkBiz('VR Active', userA, true)
  dirtyId = await mkBiz('VR Dirty', userA, true)
  foreignId = await mkBiz('VR Foreign', userB, true)
  ctx.userId = userA; ctx.businessId = activeId
})
afterAll(async () => {
  await prisma.business.deleteMany({ where: { id: { in: businessIds } } })
  await prisma.business.deleteMany({ where: { memberships: { some: { userId: { in: userIds } } } } })
  await prisma.user.deleteMany({ where: { id: { in: userIds } } })
})

const idle = { status: 'idle' } as const
/** Run steps through the action until it says imported. */
async function stepAll(businessId: string, max = 50) {
  let last = await act.historyStepAction(idle, form(vyb, { businessId }))
  for (let i = 0; i < max && last.status === 'running'; i++) last = await act.historyStepAction(idle, form(vyb, { businessId }))
  return last
}

describe('Vyapar full-history run: preview and target', () => {
  it('previews counts without writing, and offers only businesses the guard accepts', async () => {
    const before = await prisma.vyaparImportMap.count({ where: { businessId: { in: businessIds } } })
    const p = await act.previewHistoryAction({ status: 'idle' }, form(vyb))
    expect(p.status).toBe('preview')
    const rows = Object.fromEntries(p.preview!.rows.map((r) => [r.key, r]))
    expect(rows.sales.total).toBe(HISTORY_EXPECTED.liveSales + '')
    expect(rows.cancelledSales.total).toBe(HISTORY_EXPECTED.cancelledSales)
    expect(rows.purchases.total).toBe(HISTORY_EXPECTED.purchases)
    expect(p.preview!.items.stockValue).toBe(HISTORY_EXPECTED.stockValue)
    expect(p.preview!.issues.length).toBeGreaterThan(0)
    expect(p.emptyBusinesses).toEqual([])
    expect(await prisma.vyaparImportMap.count({ where: { businessId: { in: businessIds } } })).toBe(before)
  })

  it('refuses a file that is not a backup', async () => {
    const p = await act.previewHistoryAction({ status: 'idle' }, form(new Uint8Array([1, 2, 3])))
    expect(p.status).toBe('error')
  })

  it('refuses staff', async () => {
    ctx.role = 'STAFF'
    try {
      expect(await run(() => act.previewHistoryAction({ status: 'idle' }, form(vyb)))).toBeUndefined()
      expect(await run(() => act.startHistoryImportAction({ status: 'idle' }, form(vyb, { target: 'new', stateCode: '34', confirm: '1' })))).toBeUndefined()
      expect(await run(() => act.historyStepAction({ status: 'idle' }, form(vyb, { businessId: activeId })))).toBeUndefined()
    } finally { ctx.role = 'OWNER' }
  })

  it('needs the confirmation box, a state, and a business the user owns and that is empty', async () => {
    const noBox = await act.startHistoryImportAction({ status: 'idle' }, form(vyb, { target: 'new', stateCode: '34', confirm: '0' }))
    expect(noBox.status).toBe('error')
    const noState = await act.startHistoryImportAction({ status: 'idle' }, form(vyb, { target: 'new', stateCode: '', confirm: '1' }))
    expect(noState.status).toBe('error')
    const dirty = await act.startHistoryImportAction({ status: 'idle' }, form(vyb, { target: 'existing', businessId: dirtyId, confirm: '1' }))
    expect(dirty).toMatchObject({ status: 'error' })
    expect(dirty.message).toMatch(/new, empty business/)
    const foreign = await act.startHistoryImportAction({ status: 'idle' }, form(vyb, { target: 'existing', businessId: foreignId, confirm: '1' }))
    expect(foreign.status).toBe('error')
    // the step itself refuses a non-empty or foreign business too
    expect((await act.historyStepAction(idle, form(vyb, { businessId: dirtyId }))).status).toBe('error')
    expect((await act.historyStepAction(idle, form(vyb, { businessId: foreignId }))).status).toBe('error')
    expect(await prisma.vyaparImportMap.count({ where: { businessId: { in: [dirtyId, foreignId] } } })).toBe(0)
  })
})

describe('Vyapar full-history run: new business end to end', () => {
  let newId = ''
  it('creates the business owned by the user, imports, reconciles and switches the active business', async () => {
    const started = await act.startHistoryImportAction({ status: 'idle' }, form(vyb, { target: 'new', name: 'VR New', stateCode: '34', confirm: '1' }))
    expect(started.status).toBe('started')
    newId = started.businessId!
    businessIds.push(newId)
    const m = await prisma.membership.findMany({ where: { businessId: newId } })
    expect(m).toEqual([expect.objectContaining({ userId: userA, role: 'OWNER' })])
    expect(await prisma.moneyAccount.count({ where: { businessId: newId, type: 'CASH' } })).toBe(1)
    expect(cookieSets).toHaveLength(0) // not switched until the import has finished

    // the new business is listed as nothing special yet; before the first step it is still empty
    expect((await stepAll(newId)).status).toBe('imported')
    expect(cookieSets).toHaveLength(0)

    const fin = await act.historyFinishAction({ status: 'idle' }, form(vyb, { businessId: newId }))
    expect(fin.status).toBe('done')
    expect(fin.report!.diff).toBe(0)
    expect(fin.report!.passed).toBe(true)
    expect(fin.report!.rows.filter((r) => r.status === 'DIFF')).toEqual([])
    expect(fin.switched).toBe(true)
    expect(cookieSets).toEqual([{ name: 'activeBusinessId', value: newId }])
  })

  it('wrote audit entries and left other businesses alone', async () => {
    const actions = (await prisma.auditLog.findMany({ where: { businessId: newId }, select: { action: true } })).map((a) => a.action)
    for (const a of ['business.create', 'vyapar.history.start', 'vyapar.history', 'vyapar.history.money', 'vyapar.history.finish']) expect(actions).toContain(a)
    expect(await prisma.invoice.count({ where: { businessId: { in: [activeId, foreignId] } } })).toBe(0)
    expect(await prisma.vyaparImportMap.count({ where: { businessId: { in: [activeId, foreignId, dirtyId] } } })).toBe(0)
    expect(await prisma.party.count({ where: { businessId: foreignId } })).toBe(1)
  })

  it('refuses to import again into the finished business, and the check page compares read-only', async () => {
    const again = await act.startHistoryImportAction({ status: 'idle' }, form(vyb, { target: 'existing', businessId: newId, confirm: '1' }))
    expect(again.status).toBe('error')
    ctx.businessId = newId
    const before = await prisma.invoice.count({ where: { businessId: newId } })
    const c = await act.checkHistoryAction({ status: 'idle' }, form(vyb))
    expect(c.status).toBe('done')
    expect(c.report!.passed).toBe(true)
    expect(await prisma.invoice.count({ where: { businessId: newId } })).toBe(before)
    ctx.businessId = activeId
    const notImported = await act.checkHistoryAction({ status: 'idle' }, form(vyb))
    expect(notImported.status).toBe('error')
  })
})

describe('Vyapar full-history run: interrupt and resume', () => {
  it('a run stopped after every chunk resumes without duplicates and reconciles', async () => {
    const started = await act.startHistoryImportAction({ status: 'idle' }, form(vyb, { target: 'new', stateCode: '34', confirm: '1' }))
    const id = started.businessId!
    businessIds.push(id)
    const model = await readVyaparHistory(vyb)
    let steps = 0, state = await runHistoryStep(prisma, id, model, { budgetMs: -1 })
    steps++
    expect(state.state).toBe('running')
    expect((await runState(prisma, id)).started).toBe(true)

    // while unfinished it is offered for resuming, and cannot be started over as an "empty" business
    const p = await act.previewHistoryAction({ status: 'idle' }, form(vyb))
    expect(p.unfinished?.map((b) => b.id)).toContain(id)
    expect(p.emptyBusinesses?.map((b) => b.id) ?? []).not.toContain(id)
    expect((await act.startHistoryImportAction({ status: 'idle' }, form(vyb, { target: 'existing', businessId: id, confirm: '1' }))).status).toBe('started')

    while (state.state === 'running' && steps < 300) { state = await runHistoryStep(prisma, id, model, { budgetMs: -1 }); steps++ }
    expect(state.state).toBe('imported')
    expect(steps).toBeGreaterThan(5)
    expect(state.progress?.percent).toBe(100)

    expect(await prisma.invoice.count({ where: { businessId: id } })).toBe(model.sales.length + model.cancelledSales.length)
    expect(await prisma.purchase.count({ where: { businessId: id } })).toBe(model.purchases.length)
    expect(await prisma.party.count({ where: { businessId: id } })).toBe(model.parties.length)
    const maps = await prisma.vyaparImportMap.groupBy({ by: ['kind', 'vyaparId'], where: { businessId: id }, _count: true })
    expect(maps.every((m) => m._count === 1)).toBe(true)
    expect((await reconcileRun(prisma, id, model)).diff).toBe(0)
    // one start and one completion audit each, however many steps it took
    for (const a of ['vyapar.history.start', 'vyapar.history', 'vyapar.history.money']) expect(await prisma.auditLog.count({ where: { businessId: id, action: a } })).toBe(1)
    // a further step after completion is a no-op
    expect((await runHistoryStep(prisma, id, model)).state).toBe('imported')
  })

  it('the stock-value and non-GST decisions can be switched off', async () => {
    const started = await act.startHistoryImportAction({ status: 'idle' }, form(vyb, { target: 'new', stateCode: '34', confirm: '1' }))
    const id = started.businessId!
    businessIds.push(id)
    const last = await stepAll(id)
    expect(last.status).toBe('imported')
    // (the options of an earlier call are what count once a run has started)
    expect((await runState(prisma, id)).options).toEqual({ spreadAdvances: true, zeroTaxAsNonGst: true, matchVyaparStockValue: true })

    const off = await act.startHistoryImportAction({ status: 'idle' }, form(vyb, { target: 'new', stateCode: '34', confirm: '1' }))
    businessIds.push(off.businessId!)
    const model = await readVyaparHistory(vyb)
    let s = await runHistoryStep(prisma, off.businessId!, model, { options: { spreadAdvances: false, zeroTaxAsNonGst: false, matchVyaparStockValue: false } })
    for (let i = 0; i < 50 && s.state === 'running'; i++) s = await runHistoryStep(prisma, off.businessId!, model)
    expect(s.state).toBe('imported')
    expect((await runState(prisma, off.businessId!)).options).toEqual({ spreadAdvances: false, zeroTaxAsNonGst: false, matchVyaparStockValue: false })
    expect(await prisma.invoice.count({ where: { businessId: off.businessId!, isGst: false } })).toBe(0)
    expect(await prisma.stockLedger.count({ where: { businessId: off.businessId!, refType: 'STOCK_REVALUATION' } })).toBe(0)
    expect(await prisma.vyaparImportMap.count({ where: { businessId: off.businessId!, kind: 'REVAL' } })).toBe(0)
    // With the decisions off, the check is told so and still agrees on what does not depend on them
    const rep = await reconcileRun(prisma, off.businessId!, model)
    expect(rep.rows.find((r) => r.key === 'parties.balance')?.status).toBe('OK')
  })
})
