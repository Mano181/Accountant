import { getOfflineDb } from './offline-db'

/**
 * Push queued offline invoice drafts to the server. Shared by the service worker and the
 * manual "sync" button.
 *
 * - Runs under a Web Lock so only one sync runs at a time across tabs and the SW.
 * - Every request carries `clientId` (the draft id), so a retry after a lost response or a
 *   crash returns the existing invoice instead of creating a duplicate.
 * - Because of the lock, any draft still marked 'syncing' is left over from a crash and is
 *   retried.
 */
export async function syncDrafts(onSynced?: (draftId: string) => void): Promise<void> {
  const run = async () => {
    const db = getOfflineDb()
    const todo = await db.drafts.where('status').anyOf(['pending', 'failed', 'syncing']).toArray()

    for (const draft of todo) {
      try {
        await db.drafts.update(draft.id, { status: 'syncing', error: undefined })
        const res = await fetch('/api/invoices', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ ...draft.payload, clientId: draft.payload.clientId ?? draft.id }),
        })
        if (res.ok) {
          await db.drafts.delete(draft.id)
          onSynced?.(draft.id)
        } else {
          const { error } = await res.json().catch(() => ({ error: `HTTP ${res.status}` }))
          await db.drafts.update(draft.id, { status: 'failed', error: String(error) })
        }
      } catch {
        // Network still unavailable — leave pending for the next attempt
        await db.drafts.update(draft.id, { status: 'pending', error: undefined })
      }
    }
  }

  const locks = (globalThis as { navigator?: { locks?: { request: (n: string, cb: () => Promise<void>) => Promise<void> } } })
    .navigator?.locks
  if (locks?.request) await locks.request('invoice-sync', run)
  else await run()
}
