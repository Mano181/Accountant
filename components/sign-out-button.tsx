'use client'

import { useRef } from 'react'
import { signOutAction } from '@/app/(app)/actions'
import { getOfflineDb } from '@/lib/offline-db'
import { Button } from './ui'

/**
 * Signs out, first removing this device's offline copies (queued invoice drafts and cached
 * pages) so the next person on a shared device can't see or sync them. Drafts that haven't
 * synced yet would be lost, so the user is asked before they are discarded.
 */
export function SignOutButton() {
  const formRef = useRef<HTMLFormElement>(null)

  async function handleClick() {
    try {
      const db = getOfflineDb()
      const waiting = await db.drafts.count()
      if (waiting > 0) {
        const ok = window.confirm(
          `${waiting} offline invoice${waiting === 1 ? ' has' : 's have'} not synced yet. ` +
            'Signing out will delete them. Sign out anyway?',
        )
        if (!ok) return
      }
      await db.drafts.clear()
      if ('caches' in window) {
        await Promise.all(['pages', 'api-search'].map((name) => caches.delete(name)))
      }
    } catch {
      // Storage unavailable (private mode, blocked): nothing to clear, carry on signing out
    }
    formRef.current?.requestSubmit()
  }

  return (
    <form ref={formRef} action={signOutAction}>
      <Button type="button" variant="ghost" size="sm" onClick={handleClick}>
        Sign out
      </Button>
    </form>
  )
}
