'use client'

import { useRouter, usePathname, useSearchParams } from 'next/navigation'
import { Sheet } from './ui'

/** A right-hand drawer driven by `?preview=<id>`. Closing removes the param. */
export function PreviewSheet({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (open) return
        const sp = new URLSearchParams(searchParams.toString())
        sp.delete('preview')
        const qs = sp.toString()
        router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false })
      }}
      title={title}
      description={description}
      className="max-w-lg"
    >
      {children}
    </Sheet>
  )
}
