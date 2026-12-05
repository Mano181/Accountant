import type React from 'react'

/**
 * Keyboard entry for the line editors (invoice, purchase, estimate/notes/orders share it).
 * Rows carry `data-line-row={key}` and their inputs `data-line-field="desc" | "qty" | "rate"`.
 *
 *  - Enter: description -> qty -> rate -> next row's description (a new row after the last one)
 *  - Alt+Down: copy the row above into the focused row, when that row is still empty
 *
 * Attach to the element wrapping all the rows. The item search handles its own Enter first
 * (picking a result), which marks the event as handled.
 */
export function handleLineEntryKey<T extends { key: number; description: string; rate: string }>(
  e: React.KeyboardEvent<HTMLElement>,
  ctx: {
    lines: T[]
    addLine: () => void
    /** Replace the row with `toKey` by a copy of `from` (keeping its own key). */
    copyRow: (from: T, toKey: number) => void
  },
) {
  if (e.defaultPrevented) return
  const target = e.target as HTMLElement
  const rowEl = target.closest<HTMLElement>('[data-line-row]')
  if (!rowEl) return
  const container = e.currentTarget
  const rowKey = Number(rowEl.dataset.lineRow)
  const idx = ctx.lines.findIndex((l) => l.key === rowKey)
  const focusField = (row: HTMLElement | null, field: string) =>
    row?.querySelector<HTMLElement>(`[data-line-field="${field}"]`)?.focus()

  if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && target.tagName === 'INPUT') {
    e.preventDefault()
    const field = target.dataset.lineField
    if (field === 'desc') return focusField(rowEl, 'qty')
    if (field === 'qty') return focusField(rowEl, 'rate')
    // From the rate (or any later field): the next row's description, adding a row at the end
    const next = rowEl.nextElementSibling as HTMLElement | null
    if (next?.dataset.lineRow) return focusField(next, 'desc')
    ctx.addLine()
    setTimeout(() => {
      const rows = container.querySelectorAll<HTMLElement>('[data-line-row]')
      focusField(rows[rows.length - 1] ?? null, 'desc')
    }, 0)
  } else if (e.key === 'ArrowDown' && e.altKey && idx > 0) {
    const cur = ctx.lines[idx]
    if (cur.description.trim() !== '' || cur.rate !== '') return
    e.preventDefault()
    ctx.copyRow(ctx.lines[idx - 1], cur.key)
  }
}

export function LineEntryHint() {
  return (
    <p className="hidden px-3 pb-2 text-xs text-muted md:block">
      Enter moves to the next field and row · Alt+↓ copies the row above into an empty row · Ctrl/⌘+Enter saves
    </p>
  )
}
