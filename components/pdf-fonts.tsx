import path from 'node:path'
import { Font, Text } from '@react-pdf/renderer'

// Noto Sans: the Latin file has the letters and digits, the Latin-extended file has the rupee sign
const fontDir = path.join(process.cwd(), 'assets', 'fonts')
Font.register({
  family: 'NotoSans',
  fonts: [
    { src: path.join(fontDir, 'noto-sans-latin-400.woff'), fontWeight: 400 },
    { src: path.join(fontDir, 'noto-sans-latin-700.woff'), fontWeight: 700 },
  ],
})
Font.register({
  family: 'NotoSansExt',
  fonts: [
    { src: path.join(fontDir, 'noto-sans-ext-400.woff'), fontWeight: 400 },
    { src: path.join(fontDir, 'noto-sans-ext-700.woff'), fontWeight: 700 },
  ],
})

/** ₹ drawn from the font that has it. */
export function Rs({ bold }: { bold?: boolean }) {
  return <Text style={{ fontFamily: 'NotoSansExt', fontWeight: bold ? 700 : 400 }}>₹</Text>
}

