import 'dotenv/config'
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

vi.mock('next/cache', () => ({ revalidatePath: () => {}, revalidateTag: () => {} }))
vi.mock('next/navigation', () => ({
  redirect: () => { throw new Error('NEXT_REDIRECT') },
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
}))

const ctx = { businessId: '', role: 'OWNER' as 'OWNER' | 'STAFF' }
vi.mock('@/lib/tenant', () => ({
  requireBusiness: async () => ({
    userId: 'test-user', role: ctx.role,
    business: { id: ctx.businessId, name: 'Print Biz', stateCode: '33', invoicePrefix: 'PR-', nonGstPrefix: 'PRN-', lockedThrough: null },
  }),
}))

const { prisma } = await import('@/lib/db')
const actions = await import('@/app/(app)/settings/invoice-print/actions')
const assetRoute = await import('@/app/api/business-assets/[kind]/route')

const idle = { status: 'idle' } as const
const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6])
const form = (o: Record<string, string | File>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f }
const upload = (kind: string, file: File) => actions.uploadPrintAssetAction(idle, form({ kind, file }))
async function refused<T>(fn: () => Promise<T>) {
  try { await fn() } catch (e) { return e instanceof Error && e.message === 'NEXT_REDIRECT' }
  return false
}

let bizA = ''
let bizB = ''

beforeAll(async () => {
  bizA = (await prisma.business.create({ data: { name: 'Print A', stateCode: '33' } })).id
  bizB = (await prisma.business.create({ data: { name: 'Print B', stateCode: '33' } })).id
  ctx.businessId = bizA
})
afterAll(async () => {
  await prisma.business.deleteMany({ where: { id: { in: [bizA, bizB] } } })
  await prisma.$disconnect()
})

describe('invoice print settings', () => {
  it('saves theme, paper, accent, toggles and terms, and audits it', async () => {
    const r = await actions.saveInvoicePrintAction(idle, form({
      invoiceTheme: 'MODERN', invoicePaper: 'A5', invoiceAccent: '#15803d',
      printShowHsn: 'on', printShowSignature: 'on', termsAndConditions: 'Goods once sold are not returnable',
    }))
    expect(r.status).toBe('success')
    const b = await prisma.business.findUniqueOrThrow({ where: { id: bizA } })
    expect(b).toMatchObject({
      invoiceTheme: 'MODERN', invoicePaper: 'A5', invoiceAccent: '#15803d',
      printShowHsn: true, printShowDiscount: false, printShowUnit: false, printShowSignature: true, printShowBank: false,
      termsAndConditions: 'Goods once sold are not returnable',
    })
    expect(await prisma.auditLog.count({ where: { businessId: bizA, action: 'settings.invoice-print' } })).toBe(1)
  })

  it('rejects an unknown theme', async () => {
    const r = await actions.saveInvoicePrintAction(idle, form({ invoiceTheme: 'FANCY', invoicePaper: 'A4', invoiceAccent: '#c8102e' }))
    expect(r.status).toBe('error')
  })

  it('accepts a PNG, rejects text renamed .png and oversize files', async () => {
    expect((await upload('logo', new File([png], 'logo.png', { type: 'image/png' }))).status).toBe('success')
    expect(await prisma.businessAsset.findUniqueOrThrow({ where: { businessId_kind: { businessId: bizA, kind: 'LOGO' } } }))
      .toMatchObject({ mime: 'image/png' })

    const fake = await upload('signature', new File(['just some text'], 'sig.png', { type: 'image/png' }))
    expect(fake.status).toBe('error')
    const big = new Uint8Array(500 * 1024 + 1)
    big.set(png)
    expect((await upload('signature', new File([big], 'big.png', { type: 'image/png' }))).status).toBe('error')
    expect(await prisma.businessAsset.count({ where: { businessId: bizA, kind: 'SIGNATURE' } })).toBe(0)
    expect(await prisma.auditLog.count({ where: { businessId: bizA, action: 'settings.print-image' } })).toBe(1)
  })

  it('serves the image only to its own business', async () => {
    const mine = await assetRoute.GET(new Request('http://x'), { params: Promise.resolve({ kind: 'logo' }) })
    expect(mine.status).toBe(200)
    expect(mine.headers.get('content-type')).toBe('image/png')
    expect(new Uint8Array(await mine.arrayBuffer())).toEqual(png)

    ctx.businessId = bizB
    const theirs = await assetRoute.GET(new Request('http://x'), { params: Promise.resolve({ kind: 'logo' }) })
    expect(theirs.status).toBe(404)
    const unknown = await assetRoute.GET(new Request('http://x'), { params: Promise.resolve({ kind: 'other' }) })
    expect(unknown.status).toBe(404)
    ctx.businessId = bizA
  })

  it("removing one business's logo leaves the other's alone", async () => {
    ctx.businessId = bizB
    await upload('logo', new File([png], 'b.png', { type: 'image/png' }))
    ctx.businessId = bizA
    await actions.removePrintAssetAction(form({ kind: 'logo' }))
    expect(await prisma.businessAsset.count({ where: { businessId: bizA } })).toBe(0)
    expect(await prisma.businessAsset.count({ where: { businessId: bizB } })).toBe(1)
    expect(await prisma.auditLog.count({ where: { businessId: bizA, action: 'settings.print-image' } })).toBe(2)
  })

  it('refuses staff', async () => {
    ctx.role = 'STAFF'
    try {
      expect(await refused(() => actions.saveInvoicePrintAction(idle, form({ invoiceTheme: 'COMPACT', invoicePaper: 'A4', invoiceAccent: '#c8102e' })))).toBe(true)
      expect(await refused(() => upload('logo', new File([png], 'x.png', { type: 'image/png' })))).toBe(true)
      expect(await refused(() => actions.removePrintAssetAction(form({ kind: 'logo' })))).toBe(true)
    } finally {
      ctx.role = 'OWNER'
    }
    expect((await prisma.business.findUniqueOrThrow({ where: { id: bizA } })).invoiceTheme).toBe('MODERN')
  })
})
