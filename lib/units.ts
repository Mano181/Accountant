import Decimal from 'decimal.js'
import { UNITS } from './states'

/**
 * An item can be sold loose and by the box. Stock, cost and `price` are always per `unit`, the
 * smaller (loose) one; `packUnit` is the bigger one and holds `packSize` of them.
 */
export interface ItemUnits { unit: string; packUnit?: string | null; packSize?: string | null }
export interface PricedItem extends ItemUnits {
  price: string
  /** The bigger unit's own price; blank means the loose price times the size. */
  packPrice?: string | null
  wholesalePrice?: string | null
}

const n = (v: string | null | undefined) => new Decimal(v || 0)
const rate2 = (d: Decimal) => d.toDecimalPlaces(2).toString()

export const isPack = (item: ItemUnits | undefined, unit: string) =>
  Boolean(item?.packUnit && item.packUnit !== item.unit && unit === item.packUnit && n(item.packSize).greaterThan(0))

/** How many loose units one `unit` of this item is. */
export const factorOf = (item: ItemUnits | undefined, unit: string): string => (isPack(item, unit) ? n(item!.packSize).toString() : '1')

/** A line's quantity in the item's loose unit, which is what stock moves by. */
export const baseQty = (l: { qty: Decimal.Value | { toString(): string }; unitFactor: Decimal.Value | { toString(): string } }) =>
  new Decimal(l.qty.toString()).times(l.unitFactor.toString()).toDecimalPlaces(3)

/** Unit choices for a line: an item with two units offers those (and whatever an old line already says). */
export function unitsFor(item: ItemUnits | undefined, current: string): string[] {
  const list: string[] = item?.packUnit ? [item.unit, item.packUnit] : [...UNITS]
  return list.includes(current) ? list : [...list, current]
}

export function priceIn(item: PricedItem, unit: string, level: 'RETAIL' | 'WHOLESALE' = 'RETAIL'): string {
  const wholesale = level === 'WHOLESALE' && item.wholesalePrice
  const loose = wholesale ? item.wholesalePrice! : item.price
  if (!isPack(item, unit)) return loose
  if (!wholesale && n(item.packPrice).greaterThan(0)) return n(item.packPrice).toString()
  return rate2(n(loose).times(n(item.packSize)))
}

/** A rate per one unit restated per another. */
export const rateIn = (rate: string, fromFactor: string, toFactor: string) => rate2(n(rate).times(toFactor).div(fromFactor))

/** Change a line's unit: a list price becomes the other unit's list price, a typed rate is scaled. */
export function switchUnit(item: PricedItem | undefined, line: { unit: string; rate: string }, unit: string, level: 'RETAIL' | 'WHOLESALE' = 'RETAIL') {
  const from = factorOf(item, line.unit), to = factorOf(item, unit)
  if (!item || from === to || line.rate === '') return { unit, rate: line.rate }
  const listed = Number(line.rate) === Number(priceIn(item, line.unit, level))
  return { unit, rate: listed ? priceIn(item, unit, level) : rateIn(line.rate, from, to) }
}

/** "304 PCS (3 BOX + 4 PCS)" */
export function stockText(qty: string, item: ItemUnits): string {
  const q = n(qty)
  const base = `${q.toString()} ${item.unit}`
  if (!isPack(item, item.packUnit ?? '') || q.lessThan(n(item.packSize))) return base
  const packs = q.div(n(item.packSize)).floor()
  const loose = q.minus(packs.times(n(item.packSize)))
  return `${base} (${packs} ${item.packUnit}${loose.isZero() ? '' : ` + ${loose} ${item.unit}`})`
}

/** The unit fields a form needs from an item row. */
export const packFields = (i: { packUnit: string | null; packSize: { toString(): string } | null; packPrice: { toString(): string } | null }) => ({
  packUnit: i.packUnit ?? '', packSize: i.packSize ? String(i.packSize) : '', packPrice: i.packPrice ? String(i.packPrice) : '',
})
