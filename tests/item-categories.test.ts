import 'dotenv/config'
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
const redirects: string[] = []
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { redirects.push(url); throw new Error('NEXT_REDIRECT') },
}))
let bizId = ''
let role = 'OWNER'
vi.mock('@/lib/tenant', () => ({
  requireBusiness: async () => ({ business: { id: bizId }, userId: null, role }),
}))

const { prisma } = await import('@/lib/db')
const { itemCategories } = await import('@/lib/item-categories')
const actions = await import('@/app/(app)/items/categories/actions')

let otherId = ''

const form = (fields: Record<string, string | string[]>) => {
  const fd = new FormData()
  for (const [k, v] of Object.entries(fields)) for (const x of [v].flat()) fd.append(k, x)
  return fd
}
const run = async (p: Promise<unknown>) => {
  try { await p } catch (e) { if ((e as Error).message !== 'NEXT_REDIRECT') throw e }
}
const item = (businessId: string, name: string, category: string | null = null) =>
  prisma.item.create({ data: { businessId, name, category, salePrice: '10', gstRatePct: '18' } })
const categoryOf = async (id: string) => (await prisma.item.findUniqueOrThrow({ where: { id } })).category

beforeAll(async () => {
  bizId = (await prisma.business.create({ data: { name: 'Categories', stateCode: '33' } })).id
  otherId = (await prisma.business.create({ data: { name: 'Categories other', stateCode: '33' } })).id
})
afterAll(async () => { await prisma.business.deleteMany({ where: { id: { in: [bizId, otherId] } } }) })

describe('item categories', () => {
  it('adds a category with no items, and refuses the same name in another case', async () => {
    expect(await actions.addCategoryAction({ status: 'idle' }, form({ name: 'Fans' }))).toMatchObject({ status: 'success' })
    expect(await actions.addCategoryAction({ status: 'idle' }, form({ name: 'fans' }))).toMatchObject({ status: 'error' })
    expect(await actions.addCategoryAction({ status: 'idle' }, form({ name: 'Uncategorised' }))).toMatchObject({ status: 'error' })
    expect(await itemCategories(bizId)).toEqual(['Fans'])
  })

  it('sets a category on ticked items only, never another business\'s', async () => {
    const a = await item(bizId, 'Alpha switch')
    const b = await item(bizId, 'Beta bulb')
    const foreign = await item(otherId, 'Foreign switch')
    await run(actions.setItemCategoryAction(form({ ids: [a.id, foreign.id], newCategory: 'fans' })))
    expect([await categoryOf(a.id), await categoryOf(b.id), await categoryOf(foreign.id)]).toEqual(['Fans', null, null])
  })

  it('sets a category on every item matching the search', async () => {
    const c = await item(bizId, 'Gamma switch')
    await run(actions.setItemCategoryAction(form({ all: 'on', q: 'switch', filterCategory: 'Uncategorised', newCategory: 'Switches' })))
    const names = (await prisma.item.findMany({ where: { businessId: bizId, category: 'Switches' } })).map((i) => i.name)
    expect(names).toEqual([c.name])
    expect(await prisma.item.count({ where: { businessId: otherId, category: { not: null } } })).toBe(0)
  })

  it('renames, merges and deletes, keeping the items', async () => {
    await run(actions.renameCategoryAction(form({ from: 'Switches', to: 'Switchgear' })))
    expect(await itemCategories(bizId)).toEqual(['Fans', 'Switchgear'])
    await run(actions.renameCategoryAction(form({ from: 'Switchgear', to: 'FANS' })))
    expect(redirects.at(-1)).toContain('category-merged')
    expect(await itemCategories(bizId)).toEqual(['Fans'])
    expect(await prisma.item.count({ where: { businessId: bizId, category: 'Fans' } })).toBe(2)
    await run(actions.deleteCategoryAction(form({ name: 'Fans' })))
    expect(await itemCategories(bizId)).toEqual([])
    expect(await prisma.item.count({ where: { businessId: bizId } })).toBe(3)
  })

  it('is closed to staff', async () => {
    role = 'STAFF'
    await run(actions.addCategoryAction({ status: 'idle' }, form({ name: 'Staff made' })))
    expect(redirects.at(-1)).toBe('/dashboard?error=owner-only')
    expect(await itemCategories(bizId)).toEqual([])
    role = 'OWNER'
  })
})
