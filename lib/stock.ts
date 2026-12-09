import Decimal from 'decimal.js'
import type { Prisma, StockReason } from '@prisma/client'
import { FAMILY_REF_TYPES } from './stock-families'
import { postSource } from './ledger'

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

export const FIFO_DEFICIT_FILL = 'FIFO_DEFICIT_FILL'

const dec = (v: { toString(): string } | null | undefined) => new Decimal(v == null ? 0 : v.toString())
const round4 = (d: Decimal) => d.toDecimalPlaces(4, Decimal.ROUND_HALF_UP)


// ---------- FIFO valuation (Business.stockValuation = FIFO) ----------

interface FifoLayer { qty: Decimal; cost: Decimal; refId: string | null }
interface FifoDeficit { qty: Decimal; cost: Decimal }
export interface FifoState {
  layers: FifoLayer[]
  /** Units sold or returned that the layers could not cover, with the provisional cost they were valued at. Filled by the next inflow. */
  deficits: FifoDeficit[]
  /** Unit cost of the latest real inflow: the provisional cost of a shortfall. */
  lastCost: Decimal | null
}
export interface FifoRow { qtyDelta: Decimal.Value; valueDelta: Decimal.Value; refType: string | null; refId: string | null }

/** Reversals (document edited or cancelled) undo a document's movements; they are not new inflows or outflows. */
const isReversal = (refType: string | null | undefined) => /_(EDITED|CANCELLED)$/.test(refType ?? '')

export const emptyFifo = (): FifoState => ({ layers: [], deficits: [], lastCost: null })

/** Take `qty` from the oldest layers first. Returns the cost consumed and the quantity no layer could cover. */
function consumeOldest(st: FifoState, qty: Decimal): { cost: Decimal; short: Decimal } {
  let need = qty
  let cost = new Decimal(0)
  while (need.greaterThan(0) && st.layers.length > 0) {
    const l = st.layers[0]
    const take = Decimal.min(l.qty, need)
    cost = cost.plus(take.times(l.cost))
    l.qty = l.qty.minus(take)
    need = need.minus(take)
    if (l.qty.isZero()) st.layers.shift()
  }
  return { cost, short: need }
}

const cloneFifo = (st: FifoState): FifoState => ({
  layers: st.layers.map((l) => ({ ...l })),
  deficits: st.deficits.map((d) => ({ ...d })),
  lastCost: st.lastCost,
})

/** An inflow first fills the deficit (those units never become a layer); the rest is a new layer (at the front for a reversal). Returns what it filled. */
function addInflow(st: FifoState, qty: Decimal, unitCost: Decimal, refId: string | null, toFront = false): FifoDeficit[] {
  const filled: FifoDeficit[] = []
  let rest = qty
  while (rest.greaterThan(0) && st.deficits.length > 0) {
    const d = st.deficits[0]
    const take = Decimal.min(d.qty, rest)
    filled.push({ qty: take, cost: d.cost })
    d.qty = d.qty.minus(take)
    rest = rest.minus(take)
    if (d.qty.isZero()) st.deficits.shift()
  }
  if (rest.greaterThan(0)) st.layers[toFront ? 'unshift' : 'push']({ qty: rest, cost: unitCost, refId })
  return filled
}

/** What a movement does to the layers. `value` is the movement's own rupee value, which only reversals and inflows rely on. */
function applyFifo(st: FifoState, m: { qty: Decimal; value: Decimal; refType: string | null; refId: string | null }) {
  if (m.qty.isZero()) return { filled: [] as FifoDeficit[], outCost: new Decimal(0), short: new Decimal(0) }
  const reversal = isReversal(m.refType)
  const unit = m.value.div(m.qty)
  if (m.qty.greaterThan(0)) {
    // Undoing an outflow puts the goods back at the front: a sale took the oldest layers, so they are the oldest again
    const filled = addInflow(st, m.qty, unit, m.refId, reversal)
    if (!reversal) st.lastCost = unit
    return { filled, outCost: new Decimal(0), short: new Decimal(0) }
  }
  const qty = m.qty.negated()
  if (reversal) {
    // Undoing an inflow: remove the layers that document made (newest first), then whatever else is oldest
    let need = qty
    for (let i = st.layers.length - 1; i >= 0 && need.greaterThan(0); i--) {
      const l = st.layers[i]
      if (m.refId === null || l.refId !== m.refId) continue
      const take = Decimal.min(l.qty, need)
      l.qty = l.qty.minus(take)
      need = need.minus(take)
      if (l.qty.isZero()) st.layers.splice(i, 1)
    }
    const { short } = consumeOldest(st, need)
    if (short.greaterThan(0)) st.deficits.push({ qty: short, cost: unit.abs() })
    return { filled: [] as FifoDeficit[], outCost: new Decimal(0), short: new Decimal(0) }
  }
  const { cost, short } = consumeOldest(st, qty)
  return { filled: [] as FifoDeficit[], outCost: cost, short }
}

/**
 * The item's FIFO layers and deficit, derived by replaying its whole ledger in creation order
 * (`seq`). A deficit's provisional cost is read back from the outflow's own value, so the replay
 * needs nothing but the ledger. Replay (rather than a layer table) means there is nothing to keep
 * in step: a rebuild from the ledger is the state, whatever edits and cancels happened.
 */
export function replayFifo(rows: FifoRow[]): FifoState {
  const st = emptyFifo()
  for (const r of rows) {
    const qty = new Decimal(r.qtyDelta)
    const value = new Decimal(r.valueDelta)
    if (qty.isZero()) continue
    const out = applyFifo(st, { qty, value, refType: r.refType, refId: r.refId })
    if (out.short.greaterThan(0)) st.deficits.push({ qty: out.short, cost: value.negated().minus(out.outCost).div(out.short) })
  }
  return st
}

/** The unit cost a shortfall is valued at until a later purchase fixes it. */
const provisionalCost = (st: FifoState, purchasePrice: Decimal.Value | null | undefined) =>
  st.lastCost ?? dec(purchasePrice as never)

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
  let value = round4(m.value !== undefined ? new Decimal(m.value) : delta.times(unitCost))

  // FIFO: an outflow costs what the oldest layers cost; an inflow that fills a deficit corrects the earlier sale's cost
  let fillCost = new Decimal(0)
  const biz = await tx.business.findUniqueOrThrow({ where: { id: m.businessId }, select: { stockValuation: true } })
  if (biz.stockValuation === 'FIFO' && !delta.isZero()) {
    const rows = await tx.stockLedger.findMany({
      where: { businessId: m.businessId, itemId: m.itemId },
      orderBy: { seq: 'asc' },
      select: { qtyDelta: true, valueDelta: true, refType: true, refId: true },
    })
    const st = replayFifo(rows)
    const reversal = isReversal(m.refType)
    if (delta.isNegative() && !reversal) {
      const { cost, short } = consumeOldest(cloneFifo(st), delta.negated())
      value = round4(cost.plus(short.times(provisionalCost(st, item.purchasePrice))).negated())
    } else if (delta.greaterThan(0) && !reversal) {
      // Units that fill a deficit were already costed in the sale at a provisional cost; the difference is cost of goods
      if (m.value === undefined) value = round4(delta.times(unitCost))
      const unit = value.div(delta)
      for (const f of addInflow(cloneFifo(st), delta, unit, null)) fillCost = fillCost.plus(f.qty.times(unit.minus(f.cost)))
    }
  }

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

  const row = await tx.stockLedger.create({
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

  // Documents carry their goods in their own journal entry; anything else (corrections) is posted here
  if (!FAMILY_REF_TYPES.includes(m.refType)) await postSource(tx, m.businessId, 'STOCK_MOVE', row.id)

  // FIFO deficit fill: move the cost difference out of stock into cost of goods (a value-only movement, posted to COGS by the ledger)
  const fill = round4(fillCost)
  if (!fill.isZero()) {
    await moveStock(tx, {
      businessId: m.businessId, itemId: m.itemId, qtyDelta: 0, value: fill.negated(), date: m.date,
      reason: 'ADJUSTMENT', refType: FIFO_DEFICIT_FILL, refId: m.refId ?? null,
    })
  }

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

export { STOCK_FAMILIES } from './stock-families'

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
