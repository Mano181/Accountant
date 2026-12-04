import Link from 'next/link'

export default function NotFound() {
  return (
    <div className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center gap-3 px-4 text-center">
      <h1 className="text-xl font-semibold text-ink">Page not found</h1>
      <p className="text-sm text-muted">This page doesn&apos;t exist, or it belongs to another business.</p>
      <Link
        href="/dashboard"
        className="inline-flex h-11 items-center rounded-md bg-brand px-4 text-sm font-medium text-brand-fg sm:h-9"
      >
        Go to dashboard
      </Link>
    </div>
  )
}
