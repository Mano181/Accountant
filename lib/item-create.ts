import Decimal from 'decimal.js'
import type { Prisma } from '@prisma/client'
import { postSource } from './ledger'
import { todayIST } from './dates'
import type { ItemInput } from './schemas/item'

/**
 * Insert an item with its opening stock, inside the caller's transaction. Shared by the item form
 * and the inline "create item" dialog so both value and post opening stock the same way.
 * Opening stock is valued at the cost given (staff never enter one, so theirs starts at zero value).
 */
export async function insertItemWithOpening(
  tx: Prisma.TransactionClient,
  businessId: string,
  d: Omit<ItemInput, 'packUnit'> & Partial<Pick<ItemInput, 'packUnit'>>,
  role: string,
  /** The date the opening stock is dated (the cut-over date when migrating); today by default. */
  date: Date = todayIST(),
) {
  const cost = role !== 'STAFF' && d.purchasePrice != null ? new Decimal(d.purchasePrice) : null
  const openingValue = cost ? cost.times(d.openingStock) : new Decimal(0)
  const item = await tx.item.create({
    data: {
      businessId,
      name: d.name,
      hsnCode: d.hsnCode ?? null,
      barcode: d.barcode ?? null,
      unit: d.unit,
      packUnit: d.packUnit ?? null,
      packSize: d.packUnit && d.packSize != null ? String(d.packSize) : null,
      packPrice: d.packUnit && d.packPrice != null ? String(d.packPrice) : null,
      salePrice: String(d.salePrice),
      wholesalePrice: d.wholesalePrice != null ? String(d.wholesalePrice) : null,
      category: d.category ?? null,
      purchasePrice: cost ? cost.toString() : null,
      avgCost: cost ? cost.toString() : null,
      stockValue: openingValue.toString(),
      gstRatePct: String(d.gstRatePct),
      stockQty: String(d.openingStock),
      lowStockAt: d.lowStockAt != null ? String(d.lowStockAt) : null,
    },
  })

  if (d.openingStock > 0) {
    const opening = await tx.stockLedger.create({
      data: {
        businessId,
        itemId: item.id,
        date,
        qtyDelta: String(d.openingStock),
        valueDelta: openingValue.toString(),
        reason: 'OPENING',
        refType: 'ITEM',
        refId: item.id,
      },
    })
    await postSource(tx, businessId, 'STOCK_MOVE', opening.id)
  }
  return item
}
