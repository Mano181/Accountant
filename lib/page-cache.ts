/** Removes the pages and search results the service worker saved for offline use. */
export async function clearPageCaches() {
  try {
    if ('caches' in window) await Promise.all(['pages', 'api-search'].map((name) => caches.delete(name)))
  } catch {
    // Storage unavailable (private mode, blocked): nothing to clear
  }
}
