'use client'

import { useEffect, useRef } from 'react'

const SHORTCUTS: { keys: string; what: string }[] = [
  { keys: 'Ctrl/⌘ + K', what: 'Search everything and jump anywhere' },
  { keys: 'Ctrl/⌘ + N', what: 'New invoice' },
  { keys: 'Ctrl/⌘ + Shift + P', what: 'New purchase' },
  { keys: 'Ctrl/⌘ + Shift + E', what: 'New expense' },
  { keys: 'Ctrl/⌘ + S', what: 'Save the form you are filling in' },
  { keys: '/', what: 'Focus the search box on a list' },
  { keys: '?', what: 'Show this list' },
]

/** Press "?" outside a text field to see the keyboard shortcuts. */
export function ShortcutsSheet() {
  const ref = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== '?' || e.ctrlKey || e.metaKey || e.altKey) return
      const tag = (document.activeElement as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      e.preventDefault()
      const d = ref.current
      if (d && !d.open) d.showModal()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <dialog
      ref={ref}
      aria-label="Keyboard shortcuts"
      className="w-full max-w-sm rounded-lg border border-line bg-surface p-6 shadow-xl backdrop:bg-black/40 backdrop:backdrop-blur-sm"
      onClick={(e) => { if (e.target === ref.current) ref.current?.close() }}
    >
      <h2 className="mb-3 text-sm font-semibold">Keyboard shortcuts</h2>
      <dl className="grid gap-2 text-sm">
        {SHORTCUTS.map((s) => (
          <div key={s.keys} className="flex items-center justify-between gap-4">
            <dt className="text-muted">{s.what}</dt>
            <dd><kbd className="whitespace-nowrap rounded border border-line bg-canvas px-1.5 py-0.5 text-xs">{s.keys}</kbd></dd>
          </div>
        ))}
      </dl>
      <button
        type="button"
        onClick={() => ref.current?.close()}
        className="mt-4 h-9 w-full rounded-md border border-line text-sm text-ink hover:bg-canvas"
      >
        Close
      </button>
    </dialog>
  )
}
