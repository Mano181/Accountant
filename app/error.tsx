'use client'

import { useEffect } from 'react'
import Link from 'next/link'

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error(error)
  }, [error])

  return (
    <div className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center gap-3 px-4 text-center">
      <h1 className="text-xl font-semibold text-ink">Something went wrong</h1>
      <p className="text-sm text-muted">
        Your data is safe. Try again, and if it keeps happening, note the time and check the server logs
        {error.digest ? ` (ref ${error.digest})` : ''}.
      </p>
      <div className="flex gap-2">
        <button
          onClick={reset}
          className="h-11 rounded-md bg-brand px-4 text-sm font-medium text-brand-fg sm:h-9"
        >
          Try again
        </button>
        <Link
          href="/dashboard"
          className="inline-flex h-11 items-center rounded-md border border-line px-4 text-sm text-ink sm:h-9"
        >
          Go to dashboard
        </Link>
      </div>
    </div>
  )
}
