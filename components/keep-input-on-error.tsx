'use client'

import { useEffect } from 'react'

/**
 * React 19 resets a `<form action>` once its action finishes, which wipes what was typed when the
 * server refuses it. This cancels that reset for forms marked `data-status="error"`, so only
 * successful saves clear a form. It must be a native listener: React's own `onReset` doesn't fire
 * during the reset.
 */
export function KeepInputOnError() {
  useEffect(() => {
    const onReset = (e: Event) => {
      if ((e.target as HTMLFormElement).dataset.status === 'error') e.preventDefault()
    }
    document.addEventListener('reset', onReset, true)
    return () => document.removeEventListener('reset', onReset, true)
  }, [])
  return null
}
