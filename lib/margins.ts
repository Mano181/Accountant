import Decimal from 'decimal.js'
import { prisma } from './db'
import { baseQty } from './units'
import { STOCK_FAMILIES } from './stock'

const dec = (v: { toString(): string } | null | undefined) => new Decimal(v == null ? 0 : v.toString())

export interface MarginRow {
  key: string
  name: string
  qty: Decimal
  revenue: Decimal // taxable value of sales, less returns
  cost: Decimal // what the goods cost, from the stock ledger
  profit: Decimal
  /** Profit as a percentage of revenue (null when there was no revenue). */
  marginPct: number | null
}

const finish = (key: string, name: string, qty: Decimal, revenue: Decimal, cost: Decimal): MarginRow => ({
  key, name, qty, revenue, cost,
  profit: revenue.minus(cost),
  marginPct: revenue.isZero() ? null : revenue.minus(cost).div(revenue).times(100).toNumber(),
})

/**
 * Sales margin by item, customer or item category for invoices dated in [from, to), net of credit notes.
 * Cost is the stock ledger's value for those documents, so it is what the goods really cost at
 * the time they were sold (and a cancelled or edited invoice's cost is already reversed).
 * Lines typed without an item have no stock movement, so they count as revenue with no cost.
 */
export async function salesMargins(businessId: string, from: Date, to: Date, by: 'item' | 'customer' | 'category'): Promise<MarginRow[]> {
  const range = { gte: from, lt: to }
  const [invoices, notes] = await Promise.all([
    prisma.invoice.findMany({
      where: { businessId, date: range, status: { not: 'CANCELLED' } },
      select: { id: true, partyId: true, party: { select: { name: true } }, lines: { select: { itemId: true, description: true, qty: true, unitFactor: true, taxableValue: true } } },
    }),
    prisma.creditNote.findMany({
      where: { businessId, date: range },
      select: { id: true, partyId: true, party: { select: { name: true } }, lines: { select: { itemId: true, description: true, qty: true, unitFactor: true, taxableValue: true } } },
    }),
  ])

  // Cost per (document, item) from the ledger: sales are negative values, returns positive
  const ids = [...invoices.map((i) => i.id), ...notes.map((n) => n.id)]
  const ledger = ids.length
    ? await prisma.stockLedger.groupBy({
        by: ['refId', 'itemId'],
        where: { businessId, refId: { in: ids }, refType: { in: [...STOCK_FAMILIES.invoice, ...STOCK_FAMILIES.creditNote] } },
        _sum: { valueDelta: true },
      })
    : []
  const costOf = new Map<string, Decimal>() // `${docId}|${itemId}`
  for (const l of ledger) costOf.set(`${l.refId}|${l.itemId}`, dec(l._sum.valueDelta).negated())

  const itemRows = await prisma.item.findMany({ where: { businessId }, select: { id: true, name: true, category: true } })
  const itemNames = new Map(itemRows.map((i) => [i.id, i.name]))
  const itemCategory = new Map(itemRows.map((i) => [i.id, i.category]))

  const acc = new Map<string, { name: string; qty: Decimal; revenue: Decimal; cost: Decimal }>()
  const add = (key: string, name: string, qty: Decimal, revenue: Decimal, cost: Decimal) => {
    const cur = acc.get(key) ?? { name, qty: new Decimal(0), revenue: new Decimal(0), cost: new Decimal(0) }
    cur.qty = cur.qty.plus(qty)
    cur.revenue = cur.revenue.plus(revenue)
    cur.cost = cur.cost.plus(cost)
    acc.set(key, cur)
  }

  const docs = [
    ...invoices.map((d) => ({ ...d, sign: 1 })),
    ...notes.map((d) => ({ ...d, sign: -1 })),
  ]
  for (const doc of docs) {
    for (const line of doc.lines) {
      const revenue = dec(line.taxableValue).times(doc.sign)
      const qty = baseQty(line).times(doc.sign)
      // If one item appears on several lines, its ledger cost is shared in proportion to quantity
      let cost = new Decimal(0)
      if (line.itemId) {
        const totalQty = doc.lines.filter((l) => l.itemId === line.itemId).reduce((s, l) => s.plus(baseQty(l)), new Decimal(0))
        const itemCost = costOf.get(`${doc.id}|${line.itemId}`) ?? new Decimal(0)
        cost = totalQty.isZero() ? itemCost : itemCost.times(baseQty(line)).div(totalQty)
      }
      if (by === 'item') {
        const key = line.itemId ?? `text:${line.description}`
        add(key, line.itemId ? (itemNames.get(line.itemId) ?? line.description) : `${line.description} (no item)`, qty, revenue, cost)
      } else if (by === 'category') {
        const cat = (line.itemId && itemCategory.get(line.itemId)) || null
        add(cat ?? '(none)', cat ?? 'No category', qty, revenue, cost)
      } else {
        add(doc.partyId ?? 'walkin', doc.party?.name ?? 'Walk-in customers', qty, revenue, cost)
      }
    }
  }

  return [...acc.entries()]
    .map(([key, v]) => finish(key, v.name, v.qty, v.revenue, v.cost))
    .sort((a, b) => b.profit.comparedTo(a.profit))
}
