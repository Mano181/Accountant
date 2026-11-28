import { prisma } from './db'

/** The categories already used by this business's items, A to Z, for form suggestions and filters. */
export async function itemCategories(businessId: string): Promise<string[]> {
  const rows = await prisma.item.findMany({
    where: { businessId, category: { not: null } },
    distinct: ['category'],
    select: { category: true },
    orderBy: { category: 'asc' },
  })
  return rows.map((r) => r.category!).filter(Boolean)
}
