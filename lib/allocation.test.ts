import { describe, it, expect } from 'vitest'
import Decimal from 'decimal.js'
import { allocateInOrder } from './allocation'

function docs(pairs: [string, number][]) {
  return pairs.map(([id, due]) => ({ id, due: new Decimal(due) }))
}

describe('allocateInOrder', () => {
  it('settles the first bill and part of the next', () => {
    const { allocations, unallocated } = allocateInOrder(docs([['a', 100], ['b', 200]]), new Decimal(150))
    expect(allocations).toHaveLength(2)
    expect(allocations[0]).toEqual({ id: 'a', amount: new Decimal('100.00') })
    expect(allocations[1]).toEqual({ id: 'b', amount: new Decimal('50.00') })
    expect(unallocated.toFixed(2)).toBe('0.00')
  })

  it('stops inside the first bill when the amount is small', () => {
    const { allocations, unallocated } = allocateInOrder(docs([['a', 100], ['b', 200]]), new Decimal(40))
    expect(allocations).toHaveLength(1)
    expect(allocations[0]).toEqual({ id: 'a', amount: new Decimal('40.00') })
    expect(unallocated.toFixed(2)).toBe('0.00')
  })

  it('settles everything when the amount equals the total due', () => {
    const { allocations } = allocateInOrder(docs([['a', 100], ['b', 200]]), new Decimal(300))
    expect(allocations).toHaveLength(2)
    expect(allocations[0].amount.toFixed(2)).toBe('100.00')
    expect(allocations[1].amount.toFixed(2)).toBe('200.00')
  })

  it('skips bills with nothing due', () => {
    const { allocations } = allocateInOrder(docs([['a', 0], ['b', 200]]), new Decimal(50))
    expect(allocations).toHaveLength(1)
    expect(allocations[0].id).toBe('b')
  })

  it('returns unallocated remainder when amount exceeds total due', () => {
    const { allocations, unallocated } = allocateInOrder(docs([['a', 100]]), new Decimal(150))
    expect(allocations).toHaveLength(1)
    expect(allocations[0].amount.toFixed(2)).toBe('100.00')
    expect(unallocated.toFixed(2)).toBe('50.00')
  })

  it('parts add up to the amount (no paisa split)', () => {
    const amount = new Decimal('99.99')
    const { allocations, unallocated } = allocateInOrder(docs([['a', 100]]), amount)
    const total = allocations.reduce((acc, r) => acc.plus(r.amount), new Decimal(0)).plus(unallocated)
    expect(total.toFixed(2)).toBe(amount.toFixed(2))
  })
})
