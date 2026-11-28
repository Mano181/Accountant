import Decimal from 'decimal.js'
import type { Prisma, StockReason } from '@prisma/client'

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
  /**
   * Signed rupee value of this movement. Leave it out to value the movement at the item's
   * average cost (right for sales, sales returns and stock corrections). Pass it for
   * purchases and purchase returns (the document's taxable value) and for exact reversals.
   */
  value?: Decimal.Value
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

const dec = (v: { toString(): string } | null | undefined) => new Decimal(v == null ? 0 : v.toString())
const round4 = (d: Decimal) => d.toDecimalPlaces(4, Decimal.ROUND_HALF_UP)

/**
 * The single way to change stock. In the caller's transaction it
 *  - locks the item row, so two sales of the same item can't read the same balance,
 *  - writes the StockLedger row with its rupee value,
 *  - updates the item's cached quantity, value and average cost.
 *
 * Inventory value is the sum of the ledger's values, so the books always agree with the stock
 * records. Average cost is value divided by quantity whenever quantity is positive; while the
 * balance is zero or negative the last average is kept. Negative stock is allowed.
 */
export async function moveStock(tx: Tx, m: StockMove): Promise<StockMoveResult> {
  const delta = new Decimal(m.qtyDelta)

  // Lock the row for the rest of the transaction
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Item" WHERE "id" = ${m.itemId} AND "businessId" = ${m.businessId} FOR UPDATE`
  if (locked.length === 0) throw new StockItemNotFoundError()

  const item = await tx.item.findFirstOrThrow({
    where: { id: m.itemId, businessId: m.businessId },
    select: { name: true, stockQty: true, stockValue: true, avgCost: true, purchasePrice: true },
  })

  const unitCost = dec(item.avgCost ?? item.purchasePrice)
  const value = round4(m.value !== undefined ? new Decimal(m.value) : delta.times(unitCost))

  const stockQty = dec(item.stockQty).plus(delta)
  const stockValue = dec(item.stockValue).plus(value)
  const avgCost = stockQty.greaterThan(0) ? round4(stockValue.div(stockQty)) : item.avgCost

  await tx.item.update({
    where: { id: m.itemId },
    data: {
      stockQty: stockQty.toString(),
      stockValue: stockValue.toString(),
      avgCost: avgCost == null ? null : avgCost.toString(),
    },
  })

  await tx.stockLedger.create({
    data: {
      businessId: m.businessId,
      itemId: m.itemId,
      date: m.date,
      qtyDelta: delta.toString(),
      valueDelta: value.toString(),
      reason: m.reason,
      refType: m.refType,
      refId: m.refId ?? null,
    },
  })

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
 * Stock coming in from a purchase. The movement is valued at the bill's taxable value `value`
 * (not rate x quantity, so line discounts are respected). The item's reference purchase price
 * becomes the latest rate; its average cost follows from the ledger.
 */
export async function receiveStock(
  tx: Tx,
  m: Omit<StockMove, 'qtyDelta' | 'reason' | 'value'> & { qty: Decimal.Value; rate: Decimal.Value; value: Decimal.Value },
): Promise<StockMoveResult> {
  const { qty, rate, value, ...rest } = m
  const result = await moveStock(tx, { ...rest, qtyDelta: qty, value, reason: 'PURCHASE' })
  await tx.item.updateMany({
    where: { id: m.itemId, businessId: m.businessId },
    data: { purchasePrice: new Decimal(rate).toFixed(2) },
  })
  return result
}

/** Every refType a document family writes: its live movements and the reversals of them. */
export const STOCK_FAMILIES = {
  invoice: ['INVOICE', 'INVOICE_EDITED', 'INVOICE_CANCELLED'],
  purchase: ['PURCHASE', 'PURCHASE_EDITED', 'PURCHASE_CANCELLED'],
  creditNote: ['CREDIT_NOTE', 'CREDIT_NOTE_EDITED', 'CREDIT_NOTE_CANCELLED'],
  debitNote: ['DEBIT_NOTE', 'DEBIT_NOTE_EDITED', 'DEBIT_NOTE_CANCELLED'],
} as const

/**
 * Undo a document's stock movements exactly: for each item, post the opposite of the document's
 * net quantity AND net value, so the books return to where they were (a reversal never revalues
 * at today's cost). Used when a document is edited or cancelled.
 */
export async function reverseStock(
  tx: Tx,
  args: {
    businessId: string
    refId: string
    refTypes: readonly string[]
    reversalRefType: string
    date: Date
  },
): Promise<void> {
  const net = await tx.stockLedger.groupBy({
    by: ['itemId'],
    where: { businessId: args.businessId, refId: args.refId, refType: { in: [...args.refTypes] } },
    _sum: { qtyDelta: true, valueDelta: true },
  })
  for (const row of net) {
    const qty = dec(row._sum.qtyDelta)
    const value = dec(row._sum.valueDelta)
    if (qty.isZero() && value.isZero()) continue
    await moveStock(tx, {
      businessId: args.businessId,
      itemId: row.itemId,
      qtyDelta: qty.negated(),
      value: value.negated(),
      date: args.date,
      reason: 'ADJUSTMENT',
      refType: args.reversalRefType,
      refId: args.refId,
    })
  }
}
