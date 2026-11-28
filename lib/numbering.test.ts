import { describe, it, expect } from 'vitest'
import { fyCode, formatDocumentNumber, MAX_DOCUMENT_NUMBER_LENGTH } from './numbering'

describe('fyCode', () => {
  it('rolls over on 1 April', () => {
    expect(fyCode(new Date('2026-03-31T00:00:00Z'))).toBe('25-26')
    expect(fyCode(new Date('2026-04-01T00:00:00Z'))).toBe('26-27')
    expect(fyCode(new Date('2027-01-15T00:00:00Z'))).toBe('26-27')
  })
  it('handles the century boundary', () => {
    expect(fyCode(new Date('2099-05-01T00:00:00Z'))).toBe('99-00')
  })
})

describe('formatDocumentNumber', () => {
  it('builds PREFIX/FY/0001 and drops the trailing dash', () => {
    expect(formatDocumentNumber('INV-', '26-27', 1)).toBe('INV/26-27/0001')
    expect(formatDocumentNumber('BOS-', '26-27', 42)).toBe('BOS/26-27/0042')
    expect(formatDocumentNumber('CR/', '26-27', 7)).toBe('CR/26-27/0007')
  })
  it('never exceeds 16 characters', () => {
    expect(formatDocumentNumber('VERYLONGPREFIX-', '26-27', 1).length).toBeLessThanOrEqual(MAX_DOCUMENT_NUMBER_LENGTH)
    expect(formatDocumentNumber('INV-', '26-27', 123456).length).toBeLessThanOrEqual(MAX_DOCUMENT_NUMBER_LENGTH)
    expect(formatDocumentNumber('ABCDE', '26-27', 99999)).toMatch(/\/26-27\/99999$/)
  })
})
