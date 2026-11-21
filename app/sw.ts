import type { PrecacheEntry, SerwistGlobalConfig } from 'serwist'
import { Serwist, NetworkFirst, StaleWhileRevalidate, CacheFirst } from 'serwist'
import { ExpirationPlugin } from 'serwist'
import { getOfflineDb } from '@/lib/offline-db'

declare global {
  interface ServiceWorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined
  }
}

declare const self: ServiceWorkerGlobalScope

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching: [
    // API search endpoints — network first, short cache
    {
      matcher: /^\/api\/(items|parties)\/search/,
      handler: new NetworkFirst({
        cacheName: 'api-search',
        plugins: [
          new ExpirationPlugin({ maxEntries: 20, maxAgeSeconds: 60 * 60 }),
        ],
        networkTimeoutSeconds: 5,
      }),
    },
    // PDF generation — cache on demand
    {
      matcher: /^\/api\/invoices\/.*\/pdf/,
      handler: new CacheFirst({
        cacheName: 'pdf-cache',
        plugins: [
          new ExpirationPlugin({ maxEntries: 30, maxAgeSeconds: 60 * 60 * 24 * 7 }),
        ],
      }),
    },
    // App pages — stale-while-revalidate
    {
      matcher: ({ request }: { request: Request }) => request.mode === 'navigate',
      handler: new StaleWhileRevalidate({
        cacheName: 'pages',
        plugins: [
          new ExpirationPlugin({ maxEntries: 30, maxAgeSeconds: 60 * 60 * 24 }),
        ],
      }),
    },
  ],
  fallbacks: {
    entries: [
      {
        url: '/offline',
        matcher({ request }: { request: Request }) {
          return request.mode === 'navigate'
        },
      },
    ],
  },
})

serwist.addEventListeners()

// Background Sync — retry offline invoice drafts when connectivity returns
// eslint-disable-next-line @typescript-eslint/no-explicit-any
;(self as any).addEventListener('sync', (event: { tag: string; waitUntil: (p: Promise<void>) => void }) => {
  if (event.tag === 'invoice-create') {
    event.waitUntil(syncOfflineDrafts())
  }
})

async function syncOfflineDrafts(): Promise<void> {
  const db = getOfflineDb()
  const pending = await db.drafts
    .where('status')
    .anyOf(['pending', 'failed'])
    .toArray()

  for (const draft of pending) {
    try {
      await db.drafts.update(draft.id, { status: 'syncing', error: undefined })

      const res = await fetch('/api/invoices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(draft.payload),
      })

      if (res.ok) {
        await db.drafts.delete(draft.id)
        // Notify all open tabs
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const allClients = await (self as any).clients.matchAll()
        for (const client of allClients) {
          client.postMessage({ type: 'DRAFT_SYNCED', draftId: draft.id })
        }
      } else {
        const { error } = await res.json().catch(() => ({ error: `HTTP ${res.status}` }))
        await db.drafts.update(draft.id, { status: 'failed', error: String(error) })
      }
    } catch {
      // Network still unavailable — leave as pending, SW will retry on next sync event
      await db.drafts.update(draft.id, { status: 'pending', error: undefined })
    }
  }
}
