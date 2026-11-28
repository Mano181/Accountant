import Link from 'next/link'
import { Toaster } from 'sonner'
import { requireBusiness } from '@/lib/tenant'

export default async function POSLayout({ children }: { children: React.ReactNode }) {
  const { business } = await requireBusiness()
  return (
    <div className="flex h-screen flex-col">
      <header className="no-print flex h-12 shrink-0 items-center justify-between border-b border-line bg-surface px-4">
        <Link href="/dashboard" className="text-sm text-muted hover:text-ink transition-colors">
          ← Back to App
        </Link>
        <span className="text-sm font-semibold">{business.name} · POS</span>
        <Link href="/credit-notes/new" className="text-sm text-muted hover:text-ink transition-colors">
          Sales return
        </Link>
      </header>
      <main className="flex-1 overflow-hidden">{children}</main>
      <Toaster position="bottom-center" richColors />
    </div>
  )
}
