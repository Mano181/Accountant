import Decimal from 'decimal.js'
import type { Prisma, OrderStatus } from '@prisma/client'

type Tx = Prisma.TransactionClient

const dec = (v: { toString(): string } | null | undefined) => new Decimal(v == null ? 0 : v.toString())

interface Line { itemId?: string | null; description: string; qty: Decimal.Value }

/** Lines match by item; a line with no item matches by its description. */
const keyOf = (l: { itemId?: string | null; description: string }) =>
  l.itemId ? `item:${l.itemId}` : `text:${l.description.trim().toLowerCase()}`

/**
 * How much of each order line has been billed. The quantities on the order's live bills (cancelled
 * ones are left out by the caller) form a pool per item; each order line, in order, takes what it
 * needs from its item's pool, up to its own quantity. Billing more than was ordered leaves the
 * extra in the pool, so it never counts towards a line twice.
 */
export function allocateFulfilled(orderLines: Line[], billLines: Line[]): Decimal[] {
  const pool = new Map<string, Decimal>()
  for (const b of billLines) pool.set(keyOf(b), (pool.get(keyOf(b)) ?? new Decimal(0)).plus(dec(b.qty as never)))
  return orderLines.map((l) => {
    const k = keyOf(l)
    const available = pool.get(k) ?? new Decimal(0)
    const taken = Decimal.min(available, dec(l.qty as never))
    pool.set(k, available.minus(taken))
    return taken
  })
}

/** Open until something is billed, closed when every line is complete. */
export function orderStatus(orderQty: Decimal.Value[], fulfilled: Decimal[]): Exclude<OrderStatus, 'CANCELLED'> {
  const total = fulfilled.reduce((t, f) => t.plus(f), new Decimal(0))
  if (total.isZero()) return 'OPEN'
  const done = orderQty.every((q, i) => fulfilled[i].greaterThanOrEqualTo(dec(q as never)))
  return done ? 'CLOSED' : 'PARTIAL'
}

/**
 * Bring a sale order's fulfilled quantities and status up to date from the invoices raised against
 * it. Call it, in the same transaction, whenever such an invoice is created, edited or cancelled.
 * A cancelled order stays cancelled.
 */
export async function recalcSaleOrder(tx: Tx, orderId: string): Promise<void> {
  const order = await tx.saleOrder.findUnique({ where: { id: orderId }, include: { lines: { orderBy: { id: 'asc' } } } })
  if (!order) return
  const invoiceLines = await tx.invoiceLine.findMany({
    where: { invoice: { saleOrderId: orderId, status: { not: 'CANCELLED' } } },
    select: { itemId: true, description: true, qty: true },
  })
  const fulfilled = allocateFulfilled(order.lines, invoiceLines)
  for (const [i, line] of order.lines.entries()) {
    if (!dec(line.fulfilledQty).equals(fulfilled[i])) {
      await tx.saleOrderLine.update({ where: { id: line.id }, data: { fulfilledQty: fulfilled[i].toString() } })
    }
  }
  if (order.status !== 'CANCELLED') {
    const status = orderStatus(order.lines.map((l) => l.qty), fulfilled)
    if (status !== order.status) await tx.saleOrder.update({ where: { id: orderId }, data: { status } })
  }
}

/** The same for a purchase order and the purchases received against it. */
export async function recalcPurchaseOrder(tx: Tx, orderId: string): Promise<void> {
  const order = await tx.purchaseOrder.findUnique({ where: { id: orderId }, include: { lines: { orderBy: { id: 'asc' } } } })
  if (!order) return
  const purchaseLines = await tx.purchaseLine.findMany({
    where: { purchase: { purchaseOrderId: orderId, status: { not: 'CANCELLED' } } },
    select: { itemId: true, description: true, qty: true },
  })
  const fulfilled = allocateFulfilled(order.lines, purchaseLines)
  for (const [i, line] of order.lines.entries()) {
    if (!dec(line.fulfilledQty).equals(fulfilled[i])) {
      await tx.purchaseOrderLine.update({ where: { id: line.id }, data: { fulfilledQty: fulfilled[i].toString() } })
    }
  }
  if (order.status !== 'CANCELLED') {
    const status = orderStatus(order.lines.map((l) => l.qty), fulfilled)
    if (status !== order.status) await tx.purchaseOrder.update({ where: { id: orderId }, data: { status } })
  }
}

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  OPEN: 'Open',
  PARTIAL: 'Partly billed',
  CLOSED: 'Completed',
  CANCELLED: 'Cancelled',
}
export const ORDER_STATUS_TONE: Record<OrderStatus, 'warning' | 'brand' | 'positive' | 'neutral'> = {
  OPEN: 'warning',
  PARTIAL: 'brand',
  CLOSED: 'positive',
  CANCELLED: 'neutral',
}
