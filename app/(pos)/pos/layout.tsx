import Link from 'next/link'
import { Toaster } from 'sonner'
import { requireBusiness } from '@/lib/tenant'

export default async function POSLayout({ children }: { children: React.ReactNode }) {
  const { business } = await requireBusiness()
  return (
    <div className="flex h-dvh flex-col">
      <header className="no-print flex h-12 shrink-0 items-center justify-between border-b border-line bg-surface px-4">
        <Link href="/dashboard" className="text-sm text-muted hover:text-ink transition-colors">
          ← Back<span className="hidden sm:inline"> to app</span>
        </Link>
        <h1 className="min-w-0 truncate px-3 text-sm font-semibold"><span className="hidden sm:inline">{business.name} · </span>Sell (POS)</h1>
        <Link href="/credit-notes/new" className="text-sm text-muted hover:text-ink transition-colors">
          Sales return
        </Link>
      </header>
      <main className="flex-1 overflow-hidden">{children}</main>
      <Toaster position="bottom-center" richColors />
    </div>
  )
}
