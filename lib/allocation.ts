import Decimal from 'decimal.js'
import { money } from './gst'

export function allocateInOrder(
  docs: { id: string; due: Decimal }[],
  amount: Decimal,
): { allocations: { id: string; amount: Decimal }[]; unallocated: Decimal } {
  const allocations: { id: string; amount: Decimal }[] = []
  let remaining = money(amount)

  for (const doc of docs) {
    if (remaining.lessThanOrEqualTo(0)) break
    if (doc.due.lessThanOrEqualTo(0)) continue

    const allocated = Decimal.min(remaining, doc.due)
    allocations.push({ id: doc.id, amount: money(allocated) })
    remaining = money(remaining.minus(allocated))
  }

  return { allocations, unallocated: remaining }
}
