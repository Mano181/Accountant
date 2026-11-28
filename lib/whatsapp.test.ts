import { describe, it, expect } from 'vitest'
import { whatsappNumber, whatsappLink } from './whatsapp'

describe('whatsappNumber', () => {
  it('normalises Indian numbers to 91', () => {
    expect(whatsappNumber('98765 43210')).toBe('919876543210')
    expect(whatsappNumber('098765-43210')).toBe('919876543210')
    expect(whatsappNumber('+91 98765 43210')).toBe('919876543210')
    expect(whatsappNumber('919876543210')).toBe('919876543210')
  })
  it('accepts explicit international numbers and rejects junk', () => {
    expect(whatsappNumber('+44 20 7946 0958')).toBe('442079460958')
    expect(whatsappNumber('12345')).toBeNull()
    expect(whatsappNumber('')).toBeNull()
    expect(whatsappNumber(null)).toBeNull()
  })
})

describe('whatsappLink', () => {
  it('targets the customer when a number is known, and encodes the text', () => {
    expect(whatsappLink('9876543210', 'Hi & bye')).toBe('https://wa.me/919876543210?text=Hi%20%26%20bye')
  })
  it('falls back to the contact chooser', () => {
    expect(whatsappLink(null, 'x')).toBe('https://wa.me/?text=x')
  })
})
