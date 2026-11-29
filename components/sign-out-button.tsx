'use client'

import { useRef, useState } from 'react'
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
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [waiting, setWaiting] = useState(0)

  async function clearAndSignOut() {
    try {
      await getOfflineDb().drafts.clear()
      if ('caches' in window) {
        await Promise.all(['pages', 'api-search'].map((name) => caches.delete(name)))
      }
    } catch {
      // Storage unavailable (private mode, blocked): nothing to clear, carry on signing out
    }
    formRef.current?.requestSubmit()
  }

  async function handleClick() {
    try {
      const count = await getOfflineDb().drafts.count()
      if (count > 0) {
        setWaiting(count)
        dialogRef.current?.showModal()
        return
      }
    } catch {
      // Storage unavailable: nothing waiting to protect
    }
    await clearAndSignOut()
  }

  return (
    <form ref={formRef} action={signOutAction}>
      <Button type="button" variant="ghost" size="sm" onClick={handleClick}>
        Sign out
      </Button>

      <dialog
        ref={dialogRef}
        className="w-full max-w-sm rounded-lg border border-line bg-surface p-6 shadow-xl backdrop:bg-black/40 backdrop:backdrop-blur-sm"
      >
        <h2 className="mb-1 text-sm font-semibold">Sign out without syncing?</h2>
        <p className="mb-5 text-xs text-muted">
          {waiting} offline invoice{waiting === 1 ? ' has' : 's have'} not synced yet. Signing out will delete {waiting === 1 ? 'it' : 'them'}.
        </p>
        <div className="flex justify-end gap-3">
          <Button type="button" variant="secondary" size="sm" onClick={() => dialogRef.current?.close()}>
            Stay signed in
          </Button>
          <Button
            type="button"
            variant="danger"
            size="sm"
            onClick={() => {
              dialogRef.current?.close()
              void clearAndSignOut()
            }}
          >
            Sign out anyway
          </Button>
        </div>
      </dialog>
    </form>
  )
}
