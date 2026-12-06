'use client'

import { useEffect, useState } from 'react'
import { Dialog, DialogClose, Button } from './ui'

const SHORTCUTS: { keys: string; what: string }[] = [
  { keys: 'Ctrl/⌘ + K', what: 'Search everything and jump anywhere' },
  { keys: 'Ctrl/⌘ + N', what: 'New invoice' },
  { keys: 'Ctrl/⌘ + Shift + P', what: 'New purchase' },
  { keys: 'Ctrl/⌘ + Shift + E', what: 'New expense' },
  { keys: 'C then I', what: 'New invoice' },
  { keys: 'C then P', what: 'New purchase' },
  { keys: 'C then R', what: 'Money in (customer paid)' },
  { keys: 'C then M', what: 'Money out (paid supplier)' },
  { keys: 'C then E', what: 'New expense' },
  { keys: 'C then N', what: 'New party' },
  { keys: 'C then T', what: 'New item' },
  { keys: 'C then F', what: 'New proforma invoice' },
  { keys: 'C then D', what: 'New delivery challan' },
  { keys: 'Ctrl/⌘ + S', what: 'Save the form you are filling in' },
  { keys: '/', what: 'Focus the search box on a list' },
  { keys: '?', what: 'Show this list' },
]

/** Press "?" outside a text field to see the keyboard shortcuts. */
export function ShortcutsSheet() {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== '?' || e.ctrlKey || e.metaKey || e.altKey) return
      const tag = (document.activeElement as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      e.preventDefault()
      setOpen(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      title="Keyboard shortcuts"
      footer={
        <DialogClose asChild>
          <Button type="button" variant="secondary" size="sm" className="w-full">Close</Button>
        </DialogClose>
      }
    >
      <dl className="mt-3 grid gap-2 text-sm">
        {SHORTCUTS.map((s) => (
          <div key={s.keys} className="flex items-center justify-between gap-4">
            <dt className="text-muted">{s.what}</dt>
            <dd><kbd className="whitespace-nowrap rounded border border-line bg-canvas px-1.5 py-0.5 text-xs">{s.keys}</kbd></dd>
          </div>
        ))}
      </dl>
    </Dialog>
  )
}
