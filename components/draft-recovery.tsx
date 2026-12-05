'use client'

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { Button } from './ui'

/**
 * Autosave of a new document form to localStorage, so a closed tab or a crash doesn't lose it.
 * The draft is cleared when the form is submitted and written again if the server refuses it
 * (call `resave` then). While a stored draft is waiting on the banner, nothing is overwritten.
 * Storage is a convenience only: every access is wrapped in try/catch.
 */
export function useFormDraft<T>({
  storageKey,
  enabled,
  formRef,
  collect,
  isEmpty,
  deps,
}: {
  storageKey: string
  enabled: boolean
  formRef: RefObject<HTMLFormElement | null>
  collect: () => T
  isEmpty: (v: T) => boolean
  deps: unknown[]
}) {
  const [pending, setPending] = useState<T | null>(null)
  const [resolved, setResolved] = useState(false)
  const collectRef = useRef(collect)
  collectRef.current = collect
  const emptyRef = useRef(isEmpty)
  emptyRef.current = isEmpty
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const active = enabled && (resolved || pending === null)

  useEffect(() => {
    if (!enabled) return
    try {
      const raw = localStorage.getItem(storageKey)
      if (raw) {
        const v = JSON.parse(raw) as T
        if (!emptyRef.current(v)) setPending(v)
        else localStorage.removeItem(storageKey)
      }
    } catch {
      // unreadable draft or no storage: carry on without one
    }
  }, [enabled, storageKey])

  const writeNow = useCallback(() => {
    try {
      const v = collectRef.current()
      if (emptyRef.current(v)) localStorage.removeItem(storageKey)
      else localStorage.setItem(storageKey, JSON.stringify(v))
    } catch {
      // ignore
    }
  }, [storageKey])

  const schedule = useCallback(() => {
    clearTimeout(timer.current)
    timer.current = setTimeout(writeNow, 800)
  }, [writeNow])

  // State-driven changes
  useEffect(() => {
    if (active) schedule()
    return () => clearTimeout(timer.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, schedule, ...deps])

  // Changes to the uncontrolled fields (date, notes, bill number...) and the clear on submit
  useEffect(() => {
    const form = formRef.current
    if (!form || !active) return
    const onSubmit = () => {
      clearTimeout(timer.current)
      try { localStorage.removeItem(storageKey) } catch { /* ignore */ }
    }
    form.addEventListener('input', schedule)
    form.addEventListener('change', schedule)
    form.addEventListener('submit', onSubmit)
    return () => {
      form.removeEventListener('input', schedule)
      form.removeEventListener('change', schedule)
      form.removeEventListener('submit', onSubmit)
    }
  }, [active, formRef, schedule, storageKey])

  const discard = useCallback(() => {
    try { localStorage.removeItem(storageKey) } catch { /* ignore */ }
    setPending(null)
    setResolved(true)
  }, [storageKey])

  const restored = useCallback(() => {
    setPending(null)
    setResolved(true)
  }, [])

  return { pending, restored, discard, resave: writeNow }
}

export function DraftBanner({ onRestore, onDiscard }: { onRestore: () => void; onDiscard: () => void }) {
  return (
    <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/40 bg-warning/10 px-4 py-2 text-sm">
      <span>Restore unsaved draft?</span>
      <span className="flex gap-2">
        <Button type="button" size="sm" onClick={onRestore}>Restore</Button>
        <Button type="button" size="sm" variant="secondary" onClick={onDiscard}>Discard</Button>
      </span>
    </div>
  )
}
