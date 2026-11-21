'use client'

export default function OfflinePage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 p-8 text-center">
      <div className="text-4xl">📶</div>
      <h1 className="text-xl font-semibold text-ink">You&apos;re offline</h1>
      <p className="max-w-sm text-sm text-muted">
        No internet connection. Any pages you&apos;ve visited recently are still available.
        Connect to continue working.
      </p>
      <button
        onClick={() => window.location.reload()}
        className="mt-2 rounded-lg border border-line bg-surface px-4 py-2 text-sm font-medium hover:bg-canvas"
      >
        Retry
      </button>
    </div>
  )
}
