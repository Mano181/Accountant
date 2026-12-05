'use client'

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { quickCreatePartyAction } from '@/app/(app)/parties/actions'
import { GST_STATES, STATE_CODES, isValidGstin } from '@/lib/states'
import { Button, Dialog, Input, Select } from './ui'

export interface PickerParty {
  id: string
  name: string
  phone?: string | null
  gstin?: string | null
  stateCode?: string | null
}

interface PartyPickerProps {
  id?: string
  /** Form field name for the selected party id. */
  name?: string
  parties: PickerParty[]
  value: string
  onChange: (id: string, party?: PickerParty) => void
  /** Label for the "no party" choice (e.g. "Walk-in / Cash sale"). Omit when a party is required. */
  noneLabel?: string
  /** Which kind of party "Add new" creates. */
  kind: 'CUSTOMER' | 'SUPPLIER'
  required?: boolean
}

/**
 * Search-as-you-type party chooser with an inline "Add new". Searches the list it is given
 * (so it also works offline); adding a party needs the network.
 */
export function PartyPicker({ id, name = 'partyId', parties, value, onChange, noneLabel, kind, required }: PartyPickerProps) {
  const autoId = useId()
  const inputId = id ?? autoId
  const listId = `${inputId}-list`
  const wrapRef = useRef<HTMLDivElement>(null)

  const [created, setCreated] = useState<PickerParty[]>([])
  const all = useMemo(() => [...parties, ...created], [parties, created])
  const selected = all.find((p) => p.id === value)

  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [adding, setAdding] = useState(false)
  const [newName, setNewName] = useState('')
  const [newPhone, setNewPhone] = useState('')
  const [newGstin, setNewGstin] = useState('')
  const [newState, setNewState] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const q = query.trim().toLowerCase()
  const matches = useMemo(
    () =>
      (q ? all.filter((p) => p.name.toLowerCase().includes(q) || (p.phone ?? '').includes(q)) : all).slice(0, 30),
    [all, q],
  )
  const options: { id: string; label: string; sub?: string; party?: PickerParty }[] = [
    ...(noneLabel && !q ? [{ id: '', label: noneLabel }] : []),
    ...matches.map((p) => ({ id: p.id, label: p.name, sub: p.phone ?? undefined, party: p })),
  ]

  useEffect(() => setActive(0), [q, open])
  useEffect(() => {
    function onDoc(e: MouseEvent) {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [])

  function choose(opt: { id: string; party?: PickerParty }) {
    onChange(opt.id, opt.party)
    setQuery('')
    setOpen(false)
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive((a) => Math.min(a + 1, options.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)) }
    else if (e.key === 'Enter' && open && options[active]) { e.preventDefault(); choose(options[active]) }
    else if (e.key === 'Escape') setOpen(false)
  }

  async function save() {
    setSaving(true)
    setError('')
    if (newGstin && newGstin.length === 15 && !isValidGstin(newGstin)) {
      setSaving(false)
      setError('This GSTIN does not pass the check-digit test. Please re-check it.')
      return
    }
    const res = await quickCreatePartyAction({ name: newName, phone: newPhone, gstin: newGstin, stateCode: newState, type: kind })
    setSaving(false)
    if (!res.ok) { setError(res.error); return }
    setCreated((c) => [...c, res.party])
    onChange(res.party.id, res.party)
    setAdding(false); setNewName(''); setNewPhone(''); setNewGstin(''); setNewState(''); setQuery(''); setOpen(false)
  }

  const offline = typeof navigator !== 'undefined' && !navigator.onLine

  return (
    <div ref={wrapRef} className="relative">
      <input type="hidden" name={name} value={value} />
      <Input
        id={inputId}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        autoComplete="off"
        placeholder={selected ? selected.name : noneLabel ?? 'Search by name or phone…'}
        value={open ? query : selected ? selected.name : noneLabel && !value ? noneLabel : ''}
        required={required && !value}
        onFocus={() => setOpen(true)}
        onChange={(e) => { setQuery(e.target.value); setOpen(true) }}
        onKeyDown={onKeyDown}
      />
      {open && !adding && (
        <ul
          id={listId}
          role="listbox"
          className="absolute z-30 mt-1 max-h-64 w-full overflow-auto rounded-md border border-line bg-surface py-1 shadow-lg"
        >
          {options.map((o, i) => (
            <li
              key={o.id || 'none'}
              role="option"
              aria-selected={o.id === value}
              onMouseDown={(e) => { e.preventDefault(); choose(o) }}
              onMouseEnter={() => setActive(i)}
              className={`cursor-pointer px-3 py-2 text-sm ${i === active ? 'bg-canvas' : ''} ${o.id === value ? 'font-medium' : ''}`}
            >
              {o.label}
              {o.sub && <span className="ml-2 text-xs text-muted">{o.sub}</span>}
            </li>
          ))}
          {options.length === 0 && <li className="px-3 py-2 text-sm text-muted">No match</li>}
          <li
            role="option"
            aria-selected={false}
            aria-disabled={offline}
            onMouseDown={(e) => {
              e.preventDefault()
              if (offline) return
              setNewName(query.trim()); setAdding(true)
            }}
            className={`border-t border-line px-3 py-2 text-sm font-medium ${offline ? 'cursor-not-allowed text-muted' : 'cursor-pointer text-brand hover:bg-canvas'}`}
          >
            + Add {query.trim() ? `“${query.trim()}”` : 'new party'}{offline ? ' (needs internet)' : ''}
          </li>
        </ul>
      )}
      <Dialog
        open={adding}
        onOpenChange={(o) => { setAdding(o); if (!o) setError('') }}
        title="Add new party"
        footer={
          <>
            <Button type="button" variant="ghost" size="sm" onClick={() => { setAdding(false); setError('') }}>Cancel</Button>
            <Button type="button" size="sm" onClick={save} disabled={saving || !newName.trim()}>{saving ? 'Saving…' : 'Save and use'}</Button>
          </>
        }
      >
        <div className="mt-3 grid gap-3">
          <Input aria-label="Name" placeholder="Name" value={newName} onChange={(e) => setNewName(e.target.value)} autoFocus />
          <Input aria-label="Phone (optional)" placeholder="Phone (optional)" inputMode="tel" value={newPhone} onChange={(e) => setNewPhone(e.target.value)} />
          <Input
            aria-label="GSTIN (optional)"
            placeholder="GSTIN (optional)"
            maxLength={15}
            className="uppercase"
            value={newGstin}
            onChange={(e) => {
              const g = e.target.value.toUpperCase()
              setNewGstin(g)
              // The first two digits of a GSTIN are the state
              if (g.length >= 2 && STATE_CODES.includes(g.slice(0, 2))) setNewState(g.slice(0, 2))
            }}
          />
          <Select aria-label="State (optional)" value={newState} onChange={(e) => setNewState(e.target.value)}>
            <option value="">State (optional)</option>
            {GST_STATES.map((st) => (
              <option key={st.code} value={st.code}>{st.code} - {st.name}</option>
            ))}
          </Select>
          {error && <p className="text-xs text-danger" role="alert">{error}</p>}
        </div>
      </Dialog>
    </div>
  )
}
