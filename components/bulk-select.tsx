'use client'

import { createContext, useContext, useState } from 'react'
import { useFormStatus } from 'react-dom'
import { cn } from '@/lib/utils'
import { Button, Checkbox, Input, Select } from './ui'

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

/**
 * Set a category on the ticked rows, or on every item matching the list's filters. Always shown,
 * so "all matching" can be used without ticking anything.
 */
export function BulkCategoryBar({ categories, total, filters }: {
  categories: string[]
  total: number
  filters: { q?: string; stock?: string; filterCategory?: string }
}) {
  const { selected, eligible } = useBulk()
  const [all, setAll] = useState(false)
  const n = eligible.filter((id) => selected.has(id)).length
  const target = all ? total : n
  return (
    // On a phone it would push the list down a screen, so there it waits for the first tick
    <div className={cn('flex-wrap items-center gap-3 border-b border-line bg-canvas px-3 py-2 text-sm md:flex', target > 0 ? 'flex' : 'hidden')}>
      {Object.entries(filters).map(([k, v]) => v ? <input key={k} type="hidden" name={k} value={v} /> : null)}
      <span className="font-medium">{target} selected</span>
      <label className="flex items-center gap-2">
        <input type="checkbox" name="all" checked={all} onChange={(e) => setAll(e.target.checked)} />
        All {total} matching
      </label>
      <Input name="newCategory" list="bulk-categories" maxLength={60} aria-label="Category to set" onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }} placeholder="Category (blank removes)" className="w-56" />
      <datalist id="bulk-categories">
        {categories.map((c) => <option key={c} value={c} />)}
      </datalist>
      <Button
        type="submit"
        variant="secondary"
        size="sm"
        disabled={target === 0}
        onClick={(e) => {
          const name = String(new FormData(e.currentTarget.form!).get('newCategory')).trim()
          const what = name ? `Set category "${name}" on` : 'Remove the category from'
          if (!window.confirm(`${what} ${target} item${target === 1 ? '' : 's'}?`)) e.preventDefault()
        }}
      >
        Set category
      </Button>
    </div>
  )
}

/**
 * Put the ticked payments, or every one matching the list's filters, in another mode and account.
 * Like the category bar, on a phone it waits for the first tick.
 */
export function PaymentMoveBar({ total, filters, accounts }: {
  total: number
  filters: { q?: string; from?: string; to?: string; mode?: string }
  accounts: { id: string; name: string }[]
}) {
  const { selected, eligible } = useBulk()
  const [all, setAll] = useState(false)
  const [mode, setMode] = useState('')
  const { pending } = useFormStatus()
  const target = all ? total : eligible.filter((id) => selected.has(id)).length
  return (
    <div className={cn('flex-wrap items-center gap-3 border-b border-line bg-canvas px-3 py-2 text-sm md:flex', target > 0 ? 'flex' : 'hidden')}>
      {Object.entries(filters).map(([k, v]) => v ? <input key={k} type="hidden" name={k} value={v} /> : null)}
      <span className="font-medium">{target} selected</span>
      <label className="flex items-center gap-2">
        <input type="checkbox" name="all" checked={all} onChange={(e) => setAll(e.target.checked)} />
        All {total} matching
      </label>
      <Select name="toMode" aria-label="Move to" value={mode} onChange={(e) => setMode(e.target.value)} className="w-40">
        <option value="">Move to…</option>
        <option value="UPI">UPI</option>
        <option value="BANK">Bank transfer</option>
        <option value="CASH">Cash</option>
      </Select>
      {accounts.length > 2 && (
        <Select name="toAccountId" aria-label="Account" defaultValue="" className="w-44">
          <option value="">Automatic account</option>
          {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </Select>
      )}
      <Button
        type="submit"
        variant="secondary"
        size="sm"
        disabled={target === 0 || !mode || pending}
        onClick={(e) => {
          const to = { UPI: 'UPI', BANK: 'bank transfer', CASH: 'cash' }[mode]
          if (!window.confirm(`Record ${target} payment${target === 1 ? '' : 's'} as ${to}? Cheques, written-off debts and locked months are left as they are.`)) e.preventDefault()
        }}
      >
        {pending ? 'Moving…' : 'Move'}
      </Button>
    </div>
  )
}
