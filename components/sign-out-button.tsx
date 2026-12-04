'use client'

import { useRef, useState } from 'react'
import { signOutAction } from '@/app/(app)/actions'
import { getOfflineDb } from '@/lib/offline-db'
import { Button, Dialog, DialogClose } from './ui'

/**
 * Signs out, first removing this device's offline copies (queued invoice drafts and cached
 * pages) so the next person on a shared device can't see or sync them. Drafts that haven't
 * synced yet would be lost, so the user is asked before they are discarded.
 */
export function SignOutButton() {
  const formRef = useRef<HTMLFormElement>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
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
        setConfirmOpen(true)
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

      <Dialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Sign out without syncing?"
        description={`${waiting} offline invoice${waiting === 1 ? ' has' : 's have'} not synced yet. Signing out will delete ${waiting === 1 ? 'it' : 'them'}.`}
        footer={
          <>
            <DialogClose asChild>
              <Button type="button" variant="secondary" size="sm">Stay signed in</Button>
            </DialogClose>
            <Button
              type="button"
              variant="danger"
              size="sm"
              onClick={() => {
                setConfirmOpen(false)
                void clearAndSignOut()
              }}
            >
              Sign out anyway
            </Button>
          </>
        }
      />
    </form>
  )
}
