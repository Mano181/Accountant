import Link from 'next/link'

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 py-10">
      <Link
        href="/"
        className="mb-8 flex items-center gap-2 text-3xl font-bold tracking-tight"
      >
        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand text-base font-bold text-brand-fg">A</span>
        Accountant
      </Link>
      <div className="w-full max-w-sm">{children}</div>
      <p className="mt-10 text-sm text-muted">
        GST billing, inventory and finances for your business.
      </p>
    </div>
  )
}
