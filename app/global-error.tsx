'use client'

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <html lang="en">
      <body style={{ fontFamily: 'system-ui, sans-serif', padding: '2rem', textAlign: 'center' }}>
        <h1>Something went wrong</h1>
        <p>Your data is safe.{error.digest ? ` (ref ${error.digest})` : ''}</p>
        <button onClick={reset} style={{ padding: '0.5rem 1rem' }}>
          Try again
        </button>
      </body>
    </html>
  )
}
