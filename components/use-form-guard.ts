'use client'

import { useEffect, useRef } from 'react'

/**
 * Attach the returned ref to a <form>. While the user has typed something and not
 * submitted, closing or reloading the tab asks for confirmation; Ctrl/Cmd+S or Ctrl/Cmd+Enter submits.
 */
export function useFormGuard() {
  const ref = useRef<HTMLFormElement>(null)

  useEffect(() => {
    const form = ref.current
    if (!form) return
    let dirty = false
    const markDirty = () => { dirty = true }
    const markClean = () => { dirty = false }
    const beforeUnload = (e: BeforeUnloadEvent) => {
      if (!dirty) return
      e.preventDefault()
      e.returnValue = ''
    }
    const onKey = (e: KeyboardEvent) => {
      // Ctrl/Cmd+S and Ctrl/Cmd+Enter both submit (a plain save)
      if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 's' || e.key === 'Enter')) {
        e.preventDefault()
        form.requestSubmit()
      }
    }
    form.addEventListener('input', markDirty)
    form.addEventListener('change', markDirty)
    form.addEventListener('submit', markClean)
    window.addEventListener('beforeunload', beforeUnload)
    window.addEventListener('keydown', onKey)
    return () => {
      form.removeEventListener('input', markDirty)
      form.removeEventListener('change', markDirty)
      form.removeEventListener('submit', markClean)
      window.removeEventListener('beforeunload', beforeUnload)
      window.removeEventListener('keydown', onKey)
    }
  }, [])

  return ref
}
