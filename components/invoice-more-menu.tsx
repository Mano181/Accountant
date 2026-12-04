'use client'

import { MoreHorizontal } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLinkItem,
  DropdownMenuTrigger,
} from './ui'

interface MenuItem {
  href: string
  label: string
  target?: string
}

export function InvoiceMoreMenu({ items }: { items: MenuItem[] }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="More actions"
        className="inline-flex h-11 w-11 items-center justify-center rounded-md border border-line bg-surface text-ink shadow-xs hover:bg-canvas focus-visible:outline-2 focus-visible:outline-brand sm:h-9 sm:w-9"
      >
        <MoreHorizontal className="h-4 w-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-44">
        {items.map((item) => (
          <DropdownMenuLinkItem key={item.href} href={item.href} target={item.target} prefetch={false}>
            {item.label}
          </DropdownMenuLinkItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
