'use client'

import { useRouter, usePathname, useSearchParams } from 'next/navigation'
import { cn } from '@/lib/utils'

// Anything inside the row that handles its own clicks: the row must not also navigate.
const INTERACTIVE = 'a,button,input,select,textarea,label,summary,[role=checkbox],[role=menu],[role=menuitem],[role=dialog]'

interface ClickableRowProps {
  /** The document's page. Phones and keyboard-less clicks on non-preview lists go here. */
  href: string
  /** When set, a click on md+ screens opens `?preview=<id>` on the current list instead. */
  previewId?: string
  children: React.ReactNode
  className?: string
}

/**
 * A table row that opens its document when clicked. The primary cell still holds a real link,
 * which is what keyboard and screen-reader users use, so the row itself is not a tab stop.
 */
export function ClickableRow({ href, previewId, children, className }: ClickableRowProps) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()

  return (
    <tr
      className={cn('cursor-pointer hover:bg-canvas', className)}
      onClick={(e) => {
        if (e.defaultPrevented) return
        const target = e.target as HTMLElement
        if (target.closest(INTERACTIVE)) return
        if (window.getSelection()?.toString()) return // the user is selecting text
        if (previewId && window.matchMedia('(min-width: 768px)').matches) {
          const sp = new URLSearchParams(searchParams.toString())
          sp.set('preview', previewId)
          router.push(`${pathname}?${sp.toString()}`, { scroll: false })
        } else {
          router.push(href)
        }
      }}
    >
      {children}
    </tr>
  )
}
