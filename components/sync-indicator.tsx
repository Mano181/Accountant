'use client'

import { useState, useEffect } from 'react'
import { getOfflineDb } from '@/lib/offline-db'

export function SyncIndicator() {
  const [count, setCount] = useState(0)
  const [syncing, setSyncing] = useState(false)

  const refresh = async () => {
    try {
      const db = getOfflineDb()
      const n = await db.drafts.where('status').anyOf(['pending', 'syncing', 'failed']).count()
      setCount(n)
    } catch {
      // IndexedDB unavailable (SSR guard / private browsing)
    }
  }

  useEffect(() => {
    refresh()

    // Listen for changes triggered by the form or SW messages
    window.addEventListener('offline-queue-changed', refresh)

    // SW messages when a draft synced
    function onMessage(e: MessageEvent) {
      if (e.data?.type === 'DRAFT_SYNCED') refresh()
    }
    navigator.serviceWorker?.addEventListener('message', onMessage)

    return () => {
      window.removeEventListener('offline-queue-changed', refresh)
      navigator.serviceWorker?.removeEventListener('message', onMessage)
    }
  }, [refresh])

  async function manualSync() {
    if (syncing) return
    setSyncing(true)
    try {
      const db = getOfflineDb()
      const pending = await db.drafts.where('status').anyOf(['pending', 'failed']).toArray()
      for (const draft of pending) {
        try {
          await db.drafts.update(draft.id, { status: 'syncing', error: undefined })
          const res = await fetch('/api/invoices', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(draft.payload),
          })
          if (res.ok) {
            await db.drafts.delete(draft.id)
          } else {
            const { error } = await res.json().catch(() => ({ error: `HTTP ${res.status}` }))
            await db.drafts.update(draft.id, { status: 'failed', error: String(error) })
          }
        } catch {
          await db.drafts.update(draft.id, { status: 'pending', error: undefined })
        }
      }
    } finally {
      setSyncing(false)
      refresh()
    }
  }

  if (count === 0) return null

  return (
    <button
      onClick={manualSync}
      disabled={syncing}
      title="Offline invoices pending sync — tap to retry"
      className="inline-flex items-center gap-1 rounded-full bg-warning/15 px-2.5 py-0.5 text-xs font-medium text-warning hover:bg-warning/25 disabled:opacity-60"
    >
      {syncing ? 'Syncing…' : `${count} pending`}
    </button>
  )
}
