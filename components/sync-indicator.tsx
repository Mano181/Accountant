'use client'

import { useState, useEffect, useCallback } from 'react'
import { getOfflineDb } from '@/lib/offline-db'
import { syncDrafts } from '@/lib/offline-sync'

export function SyncIndicator() {
  const [count, setCount] = useState(0)
  const [syncing, setSyncing] = useState(false)

  const refresh = useCallback(async () => {
    try {
      const db = getOfflineDb()
      const n = await db.drafts.where('status').anyOf(['pending', 'syncing', 'failed']).count()
      setCount(n)
    } catch {
      // IndexedDB unavailable (SSR guard / private browsing)
    }
  }, [])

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
      await syncDrafts()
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
