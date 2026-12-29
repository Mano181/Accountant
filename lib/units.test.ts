import { describe, expect, it } from 'vitest'
import { baseQty, factorOf, priceIn, rateIn, stockText, switchUnit, unitsFor } from './units'

const screw = { unit: 'PCS', packUnit: 'BOX', packSize: '100', price: '1.5', packPrice: '120', wholesalePrice: '1.2' }
const fan = { unit: 'PCS', price: '900' }

describe('units', () => {
  it('knows how many loose units a unit holds', () => {
    expect(factorOf(screw, 'BOX')).toBe('100')
    expect(factorOf(screw, 'PCS')).toBe('1')
    expect(factorOf(fan, 'BOX')).toBe('1')
    expect(baseQty({ qty: 2.5, unitFactor: '100' }).toNumber()).toBe(250)
  })
  it('offers only the two units of such an item, plus the one already on an old line', () => {
    expect(unitsFor(screw, 'BOX')).toEqual(['PCS', 'BOX'])
    expect(unitsFor(screw, 'NOS')).toEqual(['PCS', 'BOX', 'NOS'])
    expect(unitsFor(fan, 'PCS')).toContain('MTR')
  })
  it('prices a box at its own price, else at the loose price times the size', () => {
    expect(priceIn(screw, 'BOX')).toBe('120')
    expect(priceIn({ ...screw, packPrice: '' }, 'BOX')).toBe('150')
    expect(priceIn(screw, 'BOX', 'WHOLESALE')).toBe('120')
    expect(priceIn(screw, 'PCS', 'WHOLESALE')).toBe('1.2')
  })
  it('switching a line swaps the list price, and scales a rate typed by hand', () => {
    expect(switchUnit(screw, { unit: 'PCS', rate: '1.5' }, 'BOX')).toEqual({ unit: 'BOX', rate: '120' })
    expect(switchUnit(screw, { unit: 'BOX', rate: '110' }, 'PCS')).toEqual({ unit: 'PCS', rate: '1.1' })
    expect(switchUnit(undefined, { unit: 'PCS', rate: '5' }, 'BOX')).toEqual({ unit: 'BOX', rate: '5' })
    expect(rateIn('90', '1', '100')).toBe('9000')
  })
  it('shows stock in both units', () => {
    expect(stockText('304', screw)).toBe('304 PCS (3 BOX + 4 PCS)')
    expect(stockText('300', screw)).toBe('300 PCS (3 BOX)')
    expect(stockText('40', screw)).toBe('40 PCS')
    expect(stockText('-5', screw)).toBe('-5 PCS')
    expect(stockText('7', fan)).toBe('7 PCS')
  })
})
