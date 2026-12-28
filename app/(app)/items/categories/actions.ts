'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { prisma } from '@/lib/db'
import { requireOwnerBusiness } from '@/lib/roles'
import { audit } from '@/lib/audit'
import { actionError, type ActionState } from '@/lib/action-result'
import { existingCategory } from '@/lib/item-categories'
import { itemListWhere, lowStockIds } from '@/lib/item-filters'
import { UNCATEGORISED } from '@/lib/stock-report'

const field = (formData: FormData, key: string) => String(formData.get(key) ?? '').trim()

function nameError(name: string): string | null {
  if (!name) return 'Enter a category name.'
  if (name.length > 60) return 'Keep the name to 60 characters or fewer.'
  if (name.toLowerCase() === UNCATEGORISED.toLowerCase()) return `"${UNCATEGORISED}" means no category. Choose another name.`
  return null
}

export async function addCategoryAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { business, userId } = await requireOwnerBusiness()
  const name = field(formData, 'name')
  const invalid = nameError(name)
  if (invalid) return actionError(invalid, { name: invalid })
  const existing = await existingCategory(business.id, name)
  if (existing) return actionError(`"${existing}" already exists.`, { name: `"${existing}" already exists.` })

  await prisma.itemCategory.create({ data: { businessId: business.id, name } })
  await audit({ businessId: business.id, userId, action: 'category.create', entity: 'ItemCategory', summary: `Added category ${name}` })
  revalidatePath('/items')
  return { status: 'success', message: `Added "${name}".` }
}

/** Renaming onto another category's name merges the two. */
export async function renameCategoryAction(formData: FormData) {
  const { business, userId } = await requireOwnerBusiness()
  const from = field(formData, 'from')
  let to = field(formData, 'to')
  if (!from || nameError(to)) redirect('/items/categories?error=invalid-category')

  const existing = await existingCategory(business.id, to)
  const merging = existing !== undefined && existing !== from
  if (merging) to = existing
  if (to === from) redirect('/items/categories')

  await prisma.$transaction(async (tx) => {
    const { count } = await tx.item.updateMany({ where: { businessId: business.id, category: from }, data: { category: to } })
    await tx.itemCategory.deleteMany({ where: { businessId: business.id, name: from } })
    await tx.itemCategory.upsert({
      where: { businessId_name: { businessId: business.id, name: to } },
      create: { businessId: business.id, name: to },
      update: {},
    })
    await audit({
      businessId: business.id,
      userId,
      action: merging ? 'category.merge' : 'category.rename',
      entity: 'ItemCategory',
      summary: `${merging ? 'Merged' : 'Renamed'} category ${from} into ${to} (${count} items)`,
    }, tx)
  })
  revalidatePath('/items')
  redirect(`/items/categories?success=${merging ? 'category-merged' : 'category-renamed'}`)
}

/** The items stay; they just have no category afterwards. */
export async function deleteCategoryAction(formData: FormData) {
  const { business, userId } = await requireOwnerBusiness()
  const name = field(formData, 'name')
  if (!name) redirect('/items/categories?error=invalid-category')

  await prisma.$transaction(async (tx) => {
    const { count } = await tx.item.updateMany({ where: { businessId: business.id, category: name }, data: { category: null } })
    await tx.itemCategory.deleteMany({ where: { businessId: business.id, name } })
    await audit({ businessId: business.id, userId, action: 'category.delete', entity: 'ItemCategory', summary: `Deleted category ${name} (${count} items)` }, tx)
  })
  revalidatePath('/items')
  redirect('/items/categories?success=category-deleted')
}

/**
 * Set (or, with a blank name, remove) the category of the ticked items, or with `all` of every item
 * matching the list's filters.
 */
export async function setItemCategoryAction(formData: FormData) {
  const { business, userId } = await requireOwnerBusiness()
  const filters = { q: field(formData, 'q'), stock: field(formData, 'stock'), category: field(formData, 'filterCategory') }
  const back = new URLSearchParams()
  if (filters.q) back.set('q', filters.q)
  if (filters.stock) back.set('stock', filters.stock)
  if (filters.category) back.set('category', filters.category)
  const go = (key: 'success' | 'error', code: string): never => {
    back.set(key, code)
    redirect(`/items?${back}`)
  }

  let name = field(formData, 'newCategory')
  if (name && nameError(name)) go('error', 'invalid-category')
  if (name) name = (await existingCategory(business.id, name)) ?? name

  const all = formData.get('all') === 'on'
  const ids = formData.getAll('ids').map(String)
  if (!all && ids.length === 0) go('error', 'nothing-selected')
  const where = all
    ? itemListWhere(business.id, filters, filters.stock === 'low' ? await lowStockIds(business.id) : [])
    : { businessId: business.id, id: { in: ids } }

  await prisma.$transaction(async (tx) => {
    const { count } = await tx.item.updateMany({ where, data: { category: name || null } })
    // Kept in the list even if the last item later moves out of it
    if (name) {
      await tx.itemCategory.upsert({
        where: { businessId_name: { businessId: business.id, name } },
        create: { businessId: business.id, name },
        update: {},
      })
    }
    await audit({
      businessId: business.id,
      userId,
      action: 'category.assign',
      entity: 'Item',
      summary: name ? `Set category ${name} on ${count} items` : `Removed the category from ${count} items`,
    }, tx)
  })
  revalidatePath('/items')
  go('success', 'category-set')
}
