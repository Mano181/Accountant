import { describe, it, expect } from 'vitest'
import Decimal from 'decimal.js'
import { allocateFulfilled, orderStatus } from './orders'

const fulfilled = (o: Parameters<typeof allocateFulfilled>[0], b: Parameters<typeof allocateFulfilled>[1]) =>
  allocateFulfilled(o, b).map((d) => d.toNumber())

describe('allocateFulfilled', () => {
  it('matches bill lines to order lines by item', () => {
    expect(fulfilled([{ itemId: 'a', description: 'A', qty: 10 }, { itemId: 'b', description: 'B', qty: 5 }], [{ itemId: 'a', description: 'A', qty: 4 }])).toEqual([4, 0])
  })

  it('adds up several bills for the same item', () => {
    expect(fulfilled([{ itemId: 'a', description: 'A', qty: 10 }], [{ itemId: 'a', description: 'A', qty: 4 }, { itemId: 'a', description: 'A', qty: 3 }])).toEqual([7])
  })

  it('never counts more than was ordered, however much was billed', () => {
    expect(fulfilled([{ itemId: 'a', description: 'A', qty: 5 }], [{ itemId: 'a', description: 'A', qty: 9 }])).toEqual([5])
  })

  it('fills two lines for the same item in order, without counting a bill twice', () => {
    expect(fulfilled([{ itemId: 'a', description: 'A', qty: 5 }, { itemId: 'a', description: 'A', qty: 5 }], [{ itemId: 'a', description: 'A', qty: 7 }])).toEqual([5, 2])
  })

  it('lines with no item match by description, ignoring case and spacing', () => {
    expect(fulfilled([{ description: 'Carriage', qty: 1 }], [{ description: ' carriage ', qty: 1 }])).toEqual([1])
    expect(fulfilled([{ description: 'Carriage', qty: 1 }], [{ description: 'Packing', qty: 1 }])).toEqual([0])
  })

  it('handles fractional quantities exactly', () => {
    expect(fulfilled([{ itemId: 'a', description: 'A', qty: '2.5' }], [{ itemId: 'a', description: 'A', qty: '0.1' }, { itemId: 'a', description: 'A', qty: '0.2' }])).toEqual([0.3])
  })
})

describe('orderStatus', () => {
  const d = (...n: number[]) => n.map((x) => new Decimal(x))
  it('is open until something is billed, partial until every line is done, then closed', () => {
    expect(orderStatus([10, 5], d(0, 0))).toBe('OPEN')
    expect(orderStatus([10, 5], d(10, 0))).toBe('PARTIAL')
    expect(orderStatus([10, 5], d(4, 5))).toBe('PARTIAL')
    expect(orderStatus([10, 5], d(10, 5))).toBe('CLOSED')
  })
})
