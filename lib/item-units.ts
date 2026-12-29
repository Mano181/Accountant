import Decimal from 'decimal.js'
import type { Prisma } from '@prisma/client'
import { prisma } from './db'
import { factorOf } from './units'

/**
 * Stamp each line with how many loose units its unit holds, from the item as it is now. Stored on
 * the line, so a later change of box size never alters an old document. Call it once, before saving.
 */
export async function withUnitFactors<T extends { itemId?: string | null; unit: string }>(businessId: string, lines: T[]): Promise<(T & { unitFactor: string })[]> {
  const ids = [...new Set(lines.flatMap((l) => (l.itemId ? [l.itemId] : [])))]
  const items = ids.length
    ? await prisma.item.findMany({ where: { businessId, id: { in: ids }, packUnit: { not: null } }, select: { id: true, unit: true, packUnit: true, packSize: true } })
    : []
  const byId = new Map(items.map((i) => [i.id, { unit: i.unit, packUnit: i.packUnit, packSize: i.packSize?.toString() }]))
  return lines.map((l) => ({ ...l, unitFactor: factorOf(l.itemId ? byId.get(l.itemId) : undefined, l.unit) }))
}

export interface UnitSetup { unit: string; packUnit: string | null; packSize: number | null; packPrice: number | null; salePrice: number | null }

/** Problems with a bigger unit and its size, for the item form and the two-units form. */
export function packError(d: { unit: string; packUnit?: string | null; packSize?: number | null }): { field: string; message: string } | null {
  if (!d.packUnit) return null
  if (d.packUnit === d.unit) return { field: 'packUnit', message: 'Choose two different units.' }
  if (!d.packSize || d.packSize <= 1) return { field: 'packSize', message: `Enter how many ${d.unit} are in 1 ${d.packUnit}: more than 1.` }
  return null
}

/**
 * Set an item's loose and bigger unit, inside the caller's transaction. When the item is counted in
 * what is now the bigger unit, everything counted so far is restated in the loose one: the stock
 * ledger, the level alerts, and the factor on every old line. Rupee values do not change, so the
 * books need no new entry. Returns an error message, or how many loose units one old unit became.
 */
export async function setItemUnitsTx(tx: Prisma.TransactionClient, businessId: string, itemId: string, d: UnitSetup): Promise<{ error: string } | { convertedBy: number }> {
  await tx.$queryRaw`SELECT id FROM "Item" WHERE id = ${itemId} AND "businessId" = ${businessId} FOR UPDATE`
  const item = await tx.item.findFirst({ where: { id: itemId, businessId } })
  if (!item) return { error: 'That item no longer exists.' }

  const pack = { packUnit: d.packUnit, packSize: d.packUnit ? d.packSize : null, packPrice: d.packUnit ? d.packPrice : null }
  if (d.unit === item.unit) {
    await tx.item.update({ where: { id: itemId }, data: pack })
    return { convertedBy: 1 }
  }
  if (d.packUnit !== item.unit) return { error: `Stock of this item is counted in ${item.unit}, so ${item.unit} must be one of the two units.` }

  const by = new Decimal(d.packSize!)
  await tx.$executeRaw`UPDATE "StockLedger" SET "qtyDelta" = "qtyDelta" * ${by.toString()}::numeric WHERE "itemId" = ${itemId} AND "businessId" = ${businessId}`
  const scale = { where: { itemId }, data: { unitFactor: { multiply: by.toString() } } }
  await tx.invoiceLine.updateMany(scale)
  await tx.purchaseLine.updateMany(scale)
  await tx.creditNoteLine.updateMany(scale)
  await tx.debitNoteLine.updateMany(scale)
  await tx.saleOrderLine.updateMany(scale)
  await tx.purchaseOrderLine.updateMany(scale)
  const per = (v: Prisma.Decimal | null, places: number) => (v == null ? null : new Decimal(v.toString()).div(by).toDecimalPlaces(places).toString())
  await tx.item.update({
    where: { id: itemId },
    data: {
      unit: d.unit, ...pack,
      stockQty: { multiply: by.toString() },
      lowStockAt: item.lowStockAt == null ? null : new Decimal(item.lowStockAt.toString()).times(by).toString(),
      avgCost: per(item.avgCost, 4),
      purchasePrice: per(item.purchasePrice, 2),
      wholesalePrice: per(item.wholesalePrice, 2),
      salePrice: d.salePrice != null ? String(d.salePrice) : per(item.salePrice, 2)!,
      packPrice: d.packPrice ?? (Number(item.salePrice) > 0 ? item.salePrice : null),
    },
  })
  return { convertedBy: by.toNumber() }
}
