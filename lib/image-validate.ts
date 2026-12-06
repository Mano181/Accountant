/** Logo and signature uploads: PNG or JPEG only, judged by the file's first bytes, not its name. */
export const MAX_PRINT_IMAGE_BYTES = 500 * 1024

export type PrintImageMime = 'image/png' | 'image/jpeg'

export function sniffImageMime(bytes: Uint8Array): PrintImageMime | null {
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (bytes.length > png.length && png.every((b, i) => bytes[i] === b)) return 'image/png'
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  return null
}

/** The mime type to store, or a message to show the owner. */
export function checkPrintImage(bytes: Uint8Array): { ok: true; mime: PrintImageMime } | { ok: false; error: string } {
  if (bytes.length === 0) return { ok: false, error: 'Choose an image file.' }
  if (bytes.length > MAX_PRINT_IMAGE_BYTES) return { ok: false, error: 'The image is larger than 500 KB. Use a smaller one.' }
  const mime = sniffImageMime(bytes)
  if (!mime) return { ok: false, error: 'Only PNG or JPEG images can be used.' }
  return { ok: true, mime }
}
