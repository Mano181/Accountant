import Decimal from 'decimal.js'
import type { Prisma, StockReason } from '@prisma/client'
import { money } from './gst'

type Tx = Prisma.TransactionClient

export interface StockMove {
  businessId: string
  itemId: string
  /** Positive adds stock, negative removes it. */
  qtyDelta: Decimal.Value
  date: Date
  reason: StockReason
  refType: string
  refId?: string | null
}

export interface StockMoveResult {
  name: string
  stockQty: Decimal
  /** True when the item now has negative stock (allowed, but the caller should warn). */
  negative: boolean
}

export class StockItemNotFoundError extends Error {
  constructor() {
    super('Item not found')
    this.name = 'StockItemNotFoundError'
  }
}

/**
 * The single way to change stock: updates the cached Item.stockQty and writes the
 * StockLedger row in the caller's transaction, scoped to the business.
 * Uses Decimal end-to-end (never Number). Negative stock is allowed.
 */
export async function moveStock(tx: Tx, m: StockMove): Promise<StockMoveResult> {
  const delta = new Decimal(m.qtyDelta)
  const updated = await tx.item.updateMany({
    where: { id: m.itemId, businessId: m.businessId },
    data: { stockQty: { increment: delta.toString() } },
  })
  if (updated.count === 0) throw new StockItemNotFoundError()

  await tx.stockLedger.create({
    data: {
      businessId: m.businessId,
      itemId: m.itemId,
      date: m.date,
      qtyDelta: delta.toString(),
      reason: m.reason,
      refType: m.refType,
      refId: m.refId ?? null,
    },
  })

  const item = await tx.item.findFirstOrThrow({
    where: { id: m.itemId, businessId: m.businessId },
    select: { name: true, stockQty: true },
  })
  const stockQty = new Decimal(item.stockQty.toString())
  return { name: item.name, stockQty, negative: stockQty.isNegative() }
}

/** Build the user-facing warning for items that went below zero. */
export function negativeStockWarning(moves: StockMoveResult[]): string | null {
  const neg = new Map<string, Decimal>()
  for (const m of moves) if (m.negative) neg.set(m.name, m.stockQty)
  if (neg.size === 0) return null
  return [...neg].map(([name, q]) => `${name} (${q.toString()})`).join(', ')
}

/**
 * Stock coming in from a purchase: moves the stock and updates the item's weighted-average
 * cost (purchasePrice), all in Decimal and in the caller's transaction. Only positive
 * on-hand stock counts toward the average, so a negative balance doesn't skew the cost.
 */
export async function receiveStock(
  tx: Tx,
  m: Omit<StockMove, 'qtyDelta' | 'reason'> & { qty: Decimal.Value; rate: Decimal.Value },
): Promise<StockMoveResult> {
  const qty = new Decimal(m.qty)
  const before = await tx.item.findFirst({
    where: { id: m.itemId, businessId: m.businessId },
    select: { stockQty: true, purchasePrice: true },
  })
  if (!before) throw new StockItemNotFoundError()

  const onHand = Decimal.max(new Decimal(before.stockQty.toString()), 0)
  const cost =
    before.purchasePrice === null || onHand.isZero()
      ? money(m.rate)
      : money(
          onHand
            .times(before.purchasePrice.toString())
            .plus(qty.times(m.rate))
            .div(onHand.plus(qty)),
        )

  const result = await moveStock(tx, { ...m, qtyDelta: qty, reason: 'PURCHASE' })
  await tx.item.updateMany({
    where: { id: m.itemId, businessId: m.businessId },
    data: { purchasePrice: cost.toString() },
  })
  return result
}
