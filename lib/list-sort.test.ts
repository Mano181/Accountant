import { describe, it, expect } from 'vitest'
import { listSort } from './list-sort'

describe('listSort', () => {
  it('falls back for unknown columns and bad directions', () => {
    expect(listSort('hack', 'sideways', ['date', 'total'] as const, 'date')).toEqual({ col: 'date', dir: 'desc' })
  })
  it('keeps valid input and honours the default direction', () => {
    expect(listSort('total', 'asc', ['date', 'total'] as const, 'date')).toEqual({ col: 'total', dir: 'asc' })
    expect(listSort(undefined, undefined, ['name'] as const, 'name', 'asc')).toEqual({ col: 'name', dir: 'asc' })
  })
})
