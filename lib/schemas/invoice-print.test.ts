import { describe, it, expect } from 'vitest'
import { invoicePrintSchema } from './invoice-print'

const base = { invoiceTheme: 'MODERN', invoicePaper: 'A5', invoiceAccent: '#1d4ed8' }

describe('invoicePrintSchema', () => {
  it('reads ticked boxes as true and missing ones as false', () => {
    const r = invoicePrintSchema.parse({ ...base, printShowHsn: 'on', printShowBank: 'on' })
    expect(r).toMatchObject({ printShowHsn: true, printShowBank: true, printShowDiscount: false, printShowUnit: false, printShowSignature: false })
  })

  it('rejects an unknown theme, paper or accent colour', () => {
    expect(invoicePrintSchema.safeParse({ ...base, invoiceTheme: 'FANCY' }).success).toBe(false)
    expect(invoicePrintSchema.safeParse({ ...base, invoicePaper: 'A3' }).success).toBe(false)
    expect(invoicePrintSchema.safeParse({ ...base, invoiceAccent: '#000000' }).success).toBe(false)
  })

  it('treats blank terms as none and caps their length', () => {
    expect(invoicePrintSchema.parse({ ...base, termsAndConditions: '  ' }).termsAndConditions).toBeUndefined()
    expect(invoicePrintSchema.safeParse({ ...base, termsAndConditions: 'x'.repeat(1001) }).success).toBe(false)
  })
})
