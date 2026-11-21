/**
 * Minimal ESC/POS command builder for 58mm and 80mm thermal printers.
 * 58mm = 32 chars/line, 80mm = 48 chars/line in monospace.
 */

const ESC = 0x1b
const GS = 0x1d

export const CMD = {
  INIT: [ESC, 0x40],
  ALIGN_CENTER: [ESC, 0x61, 0x01],
  ALIGN_LEFT: [ESC, 0x61, 0x00],
  ALIGN_RIGHT: [ESC, 0x61, 0x02],
  BOLD_ON: [ESC, 0x45, 0x01],
  BOLD_OFF: [ESC, 0x45, 0x00],
  DOUBLE_HEIGHT_WIDTH: [GS, 0x21, 0x11],
  NORMAL_SIZE: [GS, 0x21, 0x00],
  CUT_PARTIAL: [GS, 0x56, 0x41, 0x03],
  LINE_FEED: [0x0a],
}

export class EscPos {
  private bytes: number[] = []

  append(...cmds: number[][]): this {
    for (const cmd of cmds) this.bytes.push(...cmd)
    return this
  }

  text(str: string): this {
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i)
      // Replace rupee sign with 'Rs' (most thermal printers lack ₹ in their charset)
      if (code === 0x20b9) {
        this.bytes.push(0x52, 0x73) // 'Rs'
      } else if (code < 128) {
        this.bytes.push(code)
      } else {
        this.bytes.push(0x3f) // '?' for non-ASCII
      }
    }
    return this
  }

  line(str = ''): this {
    return this.text(str).append(CMD.LINE_FEED)
  }

  divider(char = '-', width = 32): this {
    return this.line(char.repeat(width))
  }

  row(left: string, right: string, width = 32): this {
    const space = Math.max(1, width - left.length - right.length)
    return this.line(left + ' '.repeat(space) + right)
  }

  toUint8Array(): Uint8Array {
    return new Uint8Array(this.bytes)
  }
}
