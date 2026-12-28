import type { Prisma } from '@prisma/client'
import { prisma } from './db'
import { UNCATEGORISED } from './stock-report'

export interface ItemListFilters {
  q?: string
  /** 'low' or 'negative' */
  stock?: string
  /** A category, or UNCATEGORISED for items with none. */
  category?: string
}

export async function lowStockIds(businessId: string): Promise<string[]> {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM "Item"
    WHERE "businessId" = ${businessId}
      AND "lowStockAt" IS NOT NULL
      AND "stockQty"::numeric <= "lowStockAt"::numeric
  `
  return rows.map((r) => r.id)
}

/** The items the Items list shows, shared with "set category on all matching". */
export function itemListWhere(businessId: string, f: ItemListFilters, lowIds: string[]): Prisma.ItemWhereInput {
  return {
    businessId,
    ...(f.stock === 'low' ? { id: { in: lowIds } } : {}),
    ...(f.stock === 'negative' ? { stockQty: { lt: 0 } } : {}),
    ...(f.category ? { category: f.category === UNCATEGORISED ? null : f.category } : {}),
    ...(f.q ? {
      OR: [
        { name: { contains: f.q, mode: 'insensitive' } },
        { hsnCode: { contains: f.q, mode: 'insensitive' } },
      ],
    } : {}),
  }
}
