'use client'

import { createContext, useContext, useState } from 'react'
import { Button, Checkbox } from './ui'

interface Ctx {
  selected: Set<string>
  eligible: string[]
  toggle: (id: string, on: boolean) => void
  setAll: (on: boolean) => void
}

const BulkCtx = createContext<Ctx | null>(null)

function useBulk() {
  const ctx = useContext(BulkCtx)
  if (!ctx) throw new Error('Bulk select components must be inside <BulkForm>')
  return ctx
}

/**
 * A form that submits the ids of the ticked rows as repeated `ids` fields. `eligibleIds` are the
 * rows on this page that the action can act on (the select-all box ticks exactly these).
 */
export function BulkForm({
  action,
  eligibleIds,
  children,
}: {
  action: (formData: FormData) => void | Promise<void>
  eligibleIds: string[]
  children: React.ReactNode
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const ctx: Ctx = {
    selected,
    eligible: eligibleIds,
    toggle: (id, on) =>
      setSelected((prev) => {
        const next = new Set(prev)
        if (on) next.add(id)
        else next.delete(id)
        return next
      }),
    setAll: (on) => setSelected(on ? new Set(eligibleIds) : new Set()),
  }
  return (
    <BulkCtx.Provider value={ctx}>
      <form action={action}>
        {[...selected].filter((id) => eligibleIds.includes(id)).map((id) => (
          <input key={id} type="hidden" name="ids" value={id} />
        ))}
        {children}
      </form>
    </BulkCtx.Provider>
  )
}

export function BulkRowCheckbox({ id, label }: { id: string; label: string }) {
  const { selected, toggle } = useBulk()
  return (
    // Stops the click from reaching the clickable row around it.
    <span className="-m-2 block p-2" onClick={(e) => e.stopPropagation()}>
      <Checkbox
        aria-label={label}
        checked={selected.has(id)}
        onCheckedChange={(v) => toggle(id, v === true)}
      />
    </span>
  )
}

export function BulkSelectAll() {
  const { selected, eligible, setAll } = useBulk()
  const count = eligible.filter((id) => selected.has(id)).length
  if (eligible.length === 0) return null
  return (
    <span className="-m-2 block p-2" onClick={(e) => e.stopPropagation()}>
      <Checkbox
        aria-label="Select all"
        checked={count === 0 ? false : count === eligible.length ? true : 'indeterminate'}
        onCheckedChange={(v) => setAll(v === true)}
      />
    </span>
  )
}

/** Appears once something is ticked. */
export function BulkBar({ label, hint }: { label: string; hint: string }) {
  const { selected, eligible } = useBulk()
  const n = eligible.filter((id) => selected.has(id)).length
  if (n === 0) return null
  return (
    <div className="flex items-center gap-3 border-b border-line bg-canvas px-3 py-2">
      <span className="text-sm font-medium">{n} selected</span>
      <Button type="submit" variant="secondary" size="sm">{label}</Button>
      <span className="text-xs text-muted">{hint}</span>
    </div>
  )
}
