import { describe, it, expect } from 'vitest'
import { businessSchema } from './business'

const base = {
  name: 'Raman Traders',
  stateCode: '33',
  invoicePrefix: 'INV-',
  nonGstPrefix: 'BOS-',
}

describe('businessSchema prefix validation', () => {
  it('accepts distinct GST and non-GST prefixes', () => {
    const result = businessSchema.safeParse(base)
    expect(result.success).toBe(true)
  })

  it('rejects identical prefixes', () => {
    const result = businessSchema.safeParse({ ...base, invoicePrefix: 'INV-', nonGstPrefix: 'INV-' })
    expect(result.success).toBe(false)
    if (!result.success) {
      const paths = result.error.issues.map((i) => i.path.join('.'))
      expect(paths).toContain('nonGstPrefix')
    }
  })

  it('rejects non-GST prefix that is GST prefix + digits', () => {
    // "INV-1" would clash with "INV-" because "INV-11" could be either
    const result = businessSchema.safeParse({ ...base, invoicePrefix: 'INV-', nonGstPrefix: 'INV-1' })
    expect(result.success).toBe(false)
  })

  it('accepts CH- and INV- as distinct', () => {
    const result = businessSchema.safeParse({ ...base, invoicePrefix: 'INV-', nonGstPrefix: 'CH-' })
    expect(result.success).toBe(true)
  })
})
