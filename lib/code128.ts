/**
 * Minimal Code128 subset-B encoder.
 * Encodes ASCII 32–127 (space through tilde + DEL).
 * Returns an SVG string safe to embed in HTML.
 */

// 103 Code128 symbols (ISO 15417) — each is exactly 11 modules
const PATTERNS = [
  '11011001100','11001101100','11001100110','10010011000','10010001100',
  '10001001100','10011001000','10011000100','10001100100','11001001000',
  '11001000100','11000100100','10110011100','10011011100','10011001110',
  '10111001100','10011101100','10011100110','11001110010','11001011100',
  '11001001110','11011100100','11001110100','11101101110','11101001100',
  '11100101100','11100100110','11101100100','11100110100','11100110010',
  '11011011000','11011000110','11000110110','10100011000','10001011000',
  '10001000110','10110001000','10001101000','10001100010','11010001000',
  '11000101000','11000100010','10110111000','10110001110','10001101110',
  '10111011000','10111000110','10001110110','11101110110','11010001110',
  '11000101110','11011101000','11011100010','11011101110','11101011000',
  '11101000110','11100010110','11101101000','11101100010','11100011010',
  '11101111010','11001000010','11110001010','10100110000','10100001100',
  '10010110000','10010000110','10000101100','10000100110','10110010000',
  '10110000100','10011010000','10011000010','10000110100','10000110010',
  '11000010010','11001010000','11110111010','11000010100','10001111010',
  '10100111100','10010111100','10010011110','10111100100','10011110100',
  '10011110010','11110100100','11110010100','11110010010','11011011110',
  '11011110110','11110110110','10101111000','10100011110','10001011110',
  '10111101000','10111100010','11110101000','11110100010','10111011110',
  '10111101110','11101011110','11110101110',
]

const START_B = '11010010000'
const STOP    = '1100011101011' // 13 modules

export interface Code128Options {
  /** Width of one module in px (default 2) */
  moduleWidth?: number
  /** Height of bars in px (default 60) */
  height?: number
}

export function code128Svg(value: string, opts: Code128Options = {}): string {
  const mw = opts.moduleWidth ?? 2
  const h  = opts.height ?? 60

  if (!value) throw new Error('code128Svg: value must not be empty')

  const codes: number[] = []
  for (const ch of value) {
    const v = ch.charCodeAt(0) - 32
    if (v < 0 || v > 94) throw new Error(`code128Svg: character '${ch}' (U+${ch.charCodeAt(0).toString(16)}) is not supported in Code128B`)
    codes.push(v)
  }

  // Checksum: start-B value (104) + sum of (1-based position × code value), mod 103
  let check = 104
  codes.forEach((v, i) => { check += (i + 1) * v })
  check = check % 103

  const bits = START_B + codes.map((v) => PATTERNS[v]).join('') + PATTERNS[check] + STOP

  const totalW = bits.length * mw

  // Build SVG rects for black modules only
  let rects = ''
  let x = 0
  for (const bit of bits) {
    if (bit === '1') {
      rects += `<rect x="${x}" y="0" width="${mw}" height="${h}"/>`
    }
    x += mw
  }

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" ` +
    `width="${totalW}" height="${h}" ` +
    `viewBox="0 0 ${totalW} ${h}" preserveAspectRatio="none" ` + // may be squeezed to a label's width
    `role="img" aria-label="Barcode: ${value}">` +
    `<rect width="${totalW}" height="${h}" fill="white"/>` +
    `<g fill="black">${rects}</g>` +
    `</svg>`
  )
}
