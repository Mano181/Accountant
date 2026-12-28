import { prisma } from './db'

/** This business's categories, A to Z: those added on their own plus those its items use. */
export async function itemCategories(businessId: string): Promise<string[]> {
  const [added, used] = await Promise.all([
    prisma.itemCategory.findMany({ where: { businessId }, select: { name: true } }),
    prisma.item.findMany({
      where: { businessId, category: { not: null } },
      distinct: ['category'],
      select: { category: true },
    }),
  ])
  const names = new Set([...added.map((r) => r.name), ...used.map((r) => r.category!)])
  names.delete('')
  return [...names].sort((a, b) => a.localeCompare(b))
}

/** The existing spelling of a category, ignoring case, so "fans" doesn't sit beside "Fans". */
export async function existingCategory(businessId: string, name: string): Promise<string | undefined> {
  const lower = name.toLowerCase()
  return (await itemCategories(businessId)).find((c) => c.toLowerCase() === lower)
}
