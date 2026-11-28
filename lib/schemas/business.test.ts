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

describe('GSTIN check digit', () => {
  const base = { name: 'Biz', stateCode: '27', invoicePrefix: 'INV-', nonGstPrefix: 'BOS-' }
  it('accepts a real GSTIN and rejects a one-character typo', () => {
    expect(businessSchema.safeParse({ ...base, gstin: '27AAPFU0939F1ZV' }).success).toBe(true)
    const bad = businessSchema.safeParse({ ...base, gstin: '27AAPFU0939F1ZW' })
    expect(bad.success).toBe(false)
    if (!bad.success) expect(bad.error.issues[0].message).toMatch(/check-digit/)
  })
})

describe('payment details', () => {
  const base = { name: 'Biz', stateCode: '33', invoicePrefix: 'INV-', nonGstPrefix: 'BOS-' }
  it('accepts blank payment details and valid ones', () => {
    expect(businessSchema.safeParse(base).success).toBe(true)
    const ok = businessSchema.safeParse({ ...base, bankName: 'HDFC Bank', bankAccountNo: '501000123456', bankIfsc: 'hdfc0001234', upiId: 'shop@okbank' })
    expect(ok.success).toBe(true)
    if (ok.success) expect(ok.data.bankIfsc).toBe('HDFC0001234')
  })
  it('rejects a malformed IFSC, account number and UPI ID', () => {
    expect(businessSchema.safeParse({ ...base, bankIfsc: 'HDFC1234567' }).success).toBe(false)
    expect(businessSchema.safeParse({ ...base, bankAccountNo: '12' }).success).toBe(false)
    expect(businessSchema.safeParse({ ...base, upiId: 'not a upi id' }).success).toBe(false)
  })
})
