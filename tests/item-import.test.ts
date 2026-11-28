import 'dotenv/config'
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import * as XLSX from 'xlsx'

vi.mock('next/cache', () => ({ revalidatePath: () => {}, revalidateTag: () => {} }))
vi.mock('next/navigation', () => ({
  redirect: () => { throw new Error('NEXT_REDIRECT') },
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
}))

const tenant = { businessId: '' }
vi.mock('@/lib/tenant', () => ({
  requireBusiness: async () => ({
    userId: 'test-user',
    business: { id: tenant.businessId, name: 'Import Biz', stateCode: '33' },
  }),
}))

const { prisma } = await import('@/lib/db')
const { importItemsAction } = await import('@/app/(app)/items/actions')

let bizId = ''
let otherBizId = ''

function form(rows: unknown[][], name = 'items.xlsx'): FormData {
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'S')
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer
  const fd = new FormData()
  fd.set('file', new File([new Uint8Array(buf)], name))
  return fd
}

const H = ['Item Name', 'Unit', 'Sale Price', 'GST %', 'Opening Stock']

beforeAll(async () => {
  bizId = (await prisma.business.create({ data: { name: 'Import Biz', stateCode: '33', invoicePrefix: 'IM-', nonGstPrefix: 'IMN-' } })).id
  otherBizId = (await prisma.business.create({ data: { name: 'Import Other', stateCode: '27', invoicePrefix: 'IO-', nonGstPrefix: 'ION-' } })).id
  tenant.businessId = bizId
  await prisma.item.create({ data: { businessId: bizId, name: 'Existing', salePrice: '10' } })
  await prisma.item.create({ data: { businessId: otherBizId, name: 'Other Biz Item', salePrice: '10' } })
})

afterAll(async () => {
  await prisma.business.deleteMany({ where: { id: { in: [bizId, otherBizId] } } })
})

describe('importItemsAction', () => {
  it('creates items with opening-stock ledger rows; skips duplicates and bad rows', async () => {
    const res = await importItemsAction({ status: 'idle' }, form([
      H,
      ['Fan', 'PCS', 1500, 18, 5],
      ['Wire', 'MTR', 20, 12, 0],
      ['existing', 'PCS', 10, 0, 0],      // duplicate of DB item (case-insensitive)
      ['FAN', 'PCS', 1500, 18, 5],        // duplicate within file
      ['Other Biz Item', 'PCS', 10, 0, 0], // exists only in another business → allowed
      ['Broken', 'PCS', 'abc', 0, 0],
    ]))
    expect(res.status).toBe('done')
    if (res.status !== 'done') return
    expect(res.created).toBe(3)
    expect(res.skipped.map((s) => s.row)).toEqual([4, 5, 7])

    const fan = await prisma.item.findFirstOrThrow({ where: { businessId: bizId, name: 'Fan' } })
    expect(fan.stockQty.toString()).toBe('5')
    expect(fan.gstRatePct.toString()).toBe('18')
    const ledger = await prisma.stockLedger.findMany({ where: { itemId: fan.id } })
    expect(ledger).toHaveLength(1)
    expect(ledger[0]).toMatchObject({ reason: 'OPENING', businessId: bizId })
    expect(ledger[0].qtyDelta.toString()).toBe('5')

    const wire = await prisma.item.findFirstOrThrow({ where: { businessId: bizId, name: 'Wire' } })
    expect(await prisma.stockLedger.count({ where: { itemId: wire.id } })).toBe(0)
    // same name as another business's item is fine, and the other business is untouched
    expect(await prisma.item.count({ where: { businessId: bizId, name: 'Other Biz Item' } })).toBe(1)
    expect(await prisma.item.count({ where: { businessId: otherBizId } })).toBe(1)
  })

  it('returns an error for a missing file, wrong type, or unusable sheet', async () => {
    expect((await importItemsAction({ status: 'idle' }, new FormData())).status).toBe('error')
    expect((await importItemsAction({ status: 'idle' }, form([H], 'items.pdf'))).status).toBe('error')
    expect((await importItemsAction({ status: 'idle' }, form([['x'], [1]]))).status).toBe('error')
  })
})
