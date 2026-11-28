import 'dotenv/config'
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

vi.mock('next/cache', () => ({ revalidatePath: () => {}, revalidateTag: () => {} }))

const redirects: string[] = []
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { redirects.push(url); throw new Error('NEXT_REDIRECT') },
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
}))

const ctx = { businessId: '', userId: '', role: 'OWNER' as 'OWNER' | 'STAFF', lockedThrough: null as Date | null }
vi.mock('@/lib/tenant', () => ({
  requireBusiness: async () => ({
    userId: ctx.userId,
    role: ctx.role,
    business: {
      id: ctx.businessId, name: 'P2 Biz', stateCode: '33', invoicePrefix: 'P2-', nonGstPrefix: 'P2N-',
      gstin: null, address: null, phone: null, email: null, logoUrl: null,
      defaultPaymentTermsDays: null, lockedThrough: ctx.lockedThrough,
    },
  }),
}))

vi.mock('@/lib/auth', async () => {
  const bcrypt = (await import('bcryptjs')).default
  return { hashPassword: (p: string) => bcrypt.hash(p, 4) }
})

const { prisma } = await import('@/lib/db')
const inv = await import('@/app/(app)/invoices/actions')
const items = await import('@/app/(app)/items/actions')
const team = await import('@/app/(app)/settings/team/actions')
const { loginBlocked, recordLoginFailure, clearLoginFailures } = await import('@/lib/login-limit')
const { registrationOpen } = await import('@/lib/registration')
const { todayISTString } = await import('@/lib/dates')

const idle = { status: 'idle' } as const
async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try { return await fn() } catch (e) { if (e instanceof Error && e.message === 'NEXT_REDIRECT') return undefined; throw e }
}
let bizId = '', partyId = '', itemId = ''
const stamp = Date.now()
const ownerEmail = `p2-owner-${stamp}@example.com`
const created: string[] = []

function invoiceForm(date: string) {
  const f = new FormData()
  f.set('partyId', partyId); f.set('date', date); f.set('placeOfSupplyState', '33'); f.set('isGst', 'false')
  f.set('lines', JSON.stringify([{ itemId, description: 'Thing', qty: 1, unit: 'PCS', rate: 100, discountPct: 0, gstRatePct: 0 }]))
  return f
}
const latestInvoice = () => prisma.invoice.findFirstOrThrow({ where: { businessId: bizId }, orderBy: { createdAt: 'desc' } })

beforeAll(async () => {
  const owner = await prisma.user.create({ data: { email: ownerEmail, name: 'Owner One' } })
  created.push(owner.id)
  bizId = (await prisma.business.create({ data: { name: 'P2 Biz', stateCode: '33', invoicePrefix: 'P2-', nonGstPrefix: 'P2N-' } })).id
  await prisma.membership.create({ data: { userId: owner.id, businessId: bizId, role: 'OWNER' } })
  ctx.businessId = bizId; ctx.userId = owner.id
  partyId = (await prisma.party.create({ data: { businessId: bizId, name: 'Cust', type: 'CUSTOMER', stateCode: '33' } })).id
  itemId = (await prisma.item.create({ data: { businessId: bizId, name: 'Thing', unit: 'PCS', salePrice: '100', purchasePrice: '60', stockQty: '100' } })).id
})
afterAll(async () => {
  await prisma.business.deleteMany({ where: { id: bizId } })
  await prisma.user.deleteMany({ where: { id: { in: created } } })
  await prisma.loginAttempt.deleteMany({ where: { key: { startsWith: `p2-` } } })
})

describe('audit log and createdById', () => {
  it('records who created and cancelled an invoice', async () => {
    await run(() => inv.createInvoiceAction(idle, invoiceForm(todayISTString())))
    const i = await latestInvoice()
    expect(i.createdById).toBe(ctx.userId)
    const f = new FormData(); f.set('invoiceId', i.id)
    await run(() => inv.deleteInvoiceAction(f))
    const rows = await prisma.auditLog.findMany({ where: { businessId: bizId, entityId: i.id }, orderBy: { createdAt: 'asc' } })
    expect(rows.map((r) => r.action)).toEqual(['invoice.create', 'invoice.cancel'])
    expect(rows[0].userName).toBe('Owner One')
  })
})

describe('staff restrictions', () => {
  it('staff cannot cancel an invoice (sent to the dashboard) and the invoice is untouched', async () => {
    await run(() => inv.createInvoiceAction(idle, invoiceForm(todayISTString())))
    const i = await latestInvoice()
    ctx.role = 'STAFF'
    redirects.length = 0
    const f = new FormData(); f.set('invoiceId', i.id)
    await run(() => inv.deleteInvoiceAction(f))
    expect(redirects).toContain('/dashboard?error=owner-only')
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: i.id } })).status).toBe('UNPAID')
    ctx.role = 'OWNER'
  })

  it('staff can edit today’s invoice but not an older one', async () => {
    await run(() => inv.createInvoiceAction(idle, invoiceForm('2024-01-10')))
    const old = await latestInvoice()
    await run(() => inv.createInvoiceAction(idle, invoiceForm(todayISTString())))
    const today = await latestInvoice()
    ctx.role = 'STAFF'
    expect((await inv.updateInvoiceAction(old.id, idle, invoiceForm('2024-01-10'))).status).toBe('error')
    expect((await run(() => inv.updateInvoiceAction(today.id, idle, invoiceForm(todayISTString()))))).toBeUndefined() // redirects on success
    ctx.role = 'OWNER'
  })

  it('staff cannot change an item’s cost price', async () => {
    ctx.role = 'STAFF'
    const f = new FormData()
    f.set('name', 'Thing'); f.set('hsnCode', ''); f.set('barcode', ''); f.set('unit', 'PCS'); f.set('salePrice', '120')
    f.set('purchasePrice', '1'); f.set('gstRatePct', '0'); f.set('lowStockAt', '')
    const r = await run(() => items.updateItemAction(itemId, idle, f))
    expect(r).toBeUndefined() // redirects on success
    const it = await prisma.item.findUniqueOrThrow({ where: { id: itemId } })
    expect(Number(it.salePrice)).toBe(120)
    expect(Number(it.purchasePrice)).toBe(60)
    ctx.role = 'OWNER'
  })

  it('staff cannot adjust stock or manage the team', async () => {
    ctx.role = 'STAFF'
    redirects.length = 0
    const f = new FormData(); f.set('countedQty', '5')
    await run(() => items.adjustStockAction(itemId, idle, f))
    const t = new FormData(); t.set('membershipId', 'x'); t.set('password', 'longenough')
    await run(() => team.resetStaffPasswordAction(t))
    expect(redirects.filter((r) => r === '/dashboard?error=owner-only')).toHaveLength(2)
    expect(Number((await prisma.item.findUniqueOrThrow({ where: { id: itemId } })).stockQty)).not.toBe(5)
    ctx.role = 'OWNER'
  })
})

describe('locked books', () => {
  it('blocks create, edit and cancel on or before the lock date; later dates are fine', async () => {
    await run(() => inv.createInvoiceAction(idle, invoiceForm('2024-02-10')))
    const i = await latestInvoice()
    ctx.lockedThrough = new Date('2024-02-29T00:00:00Z')

    const before = await prisma.invoice.count({ where: { businessId: bizId } })
    expect((await inv.createInvoiceAction(idle, invoiceForm('2024-02-20'))).status).toBe('error')
    expect(await prisma.invoice.count({ where: { businessId: bizId } })).toBe(before)

    expect((await inv.updateInvoiceAction(i.id, idle, invoiceForm('2024-02-10'))).status).toBe('error')
    redirects.length = 0
    const f = new FormData(); f.set('invoiceId', i.id)
    await run(() => inv.deleteInvoiceAction(f))
    expect(redirects.some((r) => r.includes('error=period-locked'))).toBe(true)
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: i.id } })).status).toBe('UNPAID')

    await run(() => inv.createInvoiceAction(idle, invoiceForm('2024-03-05')))
    expect(await prisma.invoice.count({ where: { businessId: bizId } })).toBe(before + 1)
    ctx.lockedThrough = null
  })

  it('the owner can set and clear the lock', async () => {
    const f = new FormData(); f.set('lockedThrough', '2024-03-31')
    expect((await team.setBooksLockAction(idle, f)).status).toBe('success')
    expect((await prisma.business.findUniqueOrThrow({ where: { id: bizId } })).lockedThrough?.toISOString().slice(0, 10)).toBe('2024-03-31')
    const clear = new FormData(); clear.set('lockedThrough', '')
    await team.setBooksLockAction(idle, clear)
    expect((await prisma.business.findUniqueOrThrow({ where: { id: bizId } })).lockedThrough).toBeNull()
  })
})

describe('team management', () => {
  const staffEmail = `p2-staff-${stamp}@example.com`
  it('adds staff with a temporary password, refuses duplicates, resets and removes', async () => {
    const f = new FormData(); f.set('name', 'Sam Staff'); f.set('email', staffEmail); f.set('password', 'temp-pass-1')
    expect((await team.addStaffAction(idle, f)).status).toBe('success')
    const u = await prisma.user.findUniqueOrThrow({ where: { email: staffEmail }, include: { memberships: true } })
    created.push(u.id)
    expect(u.mustChangePassword).toBe(true)
    expect(u.memberships[0]).toMatchObject({ role: 'STAFF', businessId: bizId })
    expect(u.passwordHash).toBeTruthy()
    expect(u.passwordHash).not.toContain('temp-pass-1')

    expect((await team.addStaffAction(idle, f)).status).toBe('error')

    await prisma.user.update({ where: { id: u.id }, data: { mustChangePassword: false } })
    const reset = new FormData(); reset.set('membershipId', u.memberships[0].id); reset.set('password', 'another-temp-2')
    await run(() => team.resetStaffPasswordAction(reset))
    expect((await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).mustChangePassword).toBe(true)

    const rm = new FormData(); rm.set('membershipId', u.memberships[0].id)
    await run(() => team.removeStaffAction(rm))
    expect(await prisma.membership.count({ where: { userId: u.id } })).toBe(0)

    const actions = (await prisma.auditLog.findMany({ where: { businessId: bizId, action: { startsWith: 'staff.' } } })).map((r) => r.action).sort()
    expect(actions).toEqual(['staff.add', 'staff.remove', 'staff.reset-password'])
  })

  it('cannot reset or remove the owner through the staff forms', async () => {
    const owner = await prisma.membership.findFirstOrThrow({ where: { businessId: bizId, role: 'OWNER' } })
    const f = new FormData(); f.set('membershipId', owner.id)
    await run(() => team.removeStaffAction(f))
    expect(await prisma.membership.count({ where: { id: owner.id } })).toBe(1)
  })
})

describe('sign-in limits and registration', () => {
  const key = `p2-${stamp}@example.com`
  it('blocks after 5 failures and clears on success', async () => {
    expect(await loginBlocked(key)).toBe(false)
    for (let n = 0; n < 5; n++) await recordLoginFailure(key)
    expect(await loginBlocked(key)).toBe(true)
    await clearLoginFailures(key)
    expect(await loginBlocked(key)).toBe(false)
  })

  it('sign-up is closed once a user exists, unless explicitly enabled', async () => {
    const prev = process.env.REGISTRATION_ENABLED
    delete process.env.REGISTRATION_ENABLED
    expect(await registrationOpen()).toBe(false)
    process.env.REGISTRATION_ENABLED = 'true'
    expect(await registrationOpen()).toBe(true)
    if (prev === undefined) delete process.env.REGISTRATION_ENABLED
    else process.env.REGISTRATION_ENABLED = prev
  })
})
