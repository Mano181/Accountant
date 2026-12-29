import type { PrecacheEntry, SerwistGlobalConfig } from 'serwist'
import { Serwist, NetworkFirst } from 'serwist'
import { ExpirationPlugin } from 'serwist'
import { syncDrafts } from '@/lib/offline-sync'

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
    // App pages — always from the network (balances and stock must be current); the cached
    // copy is only for when the network is unreachable
    {
      matcher: ({ request }: { request: Request }) => request.mode === 'navigate',
      handler: new NetworkFirst({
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
  await syncDrafts(async (draftId) => {
    // Notify all open tabs
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const allClients = await (self as any).clients.matchAll()
    for (const client of allClients) {
      client.postMessage({ type: 'DRAFT_SYNCED', draftId })
    }
  })
}
