import { describe, it, expect } from 'vitest'
import { checkPrintImage, sniffImageMime, MAX_PRINT_IMAGE_BYTES } from './image-validate'

const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10])

describe('image magic bytes', () => {
  it('recognises PNG and JPEG', () => {
    expect(sniffImageMime(png)).toBe('image/png')
    expect(sniffImageMime(jpeg)).toBe('image/jpeg')
  })

  it('rejects text, SVG and GIF whatever they are called', () => {
    const enc = (s: string) => new TextEncoder().encode(s)
    expect(sniffImageMime(enc('hello this is not an image'))).toBeNull()
    expect(sniffImageMime(enc('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull()
    expect(sniffImageMime(enc('GIF89a....'))).toBeNull()
  })

  it('checks size and emptiness', () => {
    expect(checkPrintImage(png)).toEqual({ ok: true, mime: 'image/png' })
    expect(checkPrintImage(new Uint8Array(0)).ok).toBe(false)
    const big = new Uint8Array(MAX_PRINT_IMAGE_BYTES + 1)
    big.set(png)
    expect(checkPrintImage(big).ok).toBe(false)
  })
})
