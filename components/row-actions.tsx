'use client'

import { MoreHorizontal } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuLinkItem, DropdownMenuTrigger } from './ui'

export interface RowAction {
  label: string
  href: string
  target?: string
}

/** The trailing "⋯" menu of a list row. */
export function RowActions({ actions, label = 'Row actions' }: { actions: RowAction[]; label?: string }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={label}
        className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted hover:bg-line/50 hover:text-ink focus-visible:outline-2 focus-visible:outline-brand"
      >
        <MoreHorizontal className="h-4 w-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-48">
        {actions.map((a) => (
          <DropdownMenuLinkItem key={a.label} href={a.href} target={a.target} prefetch={false}>
            {a.label}
          </DropdownMenuLinkItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
