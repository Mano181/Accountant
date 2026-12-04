'use client'

import * as React from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { cn } from '@/lib/utils'

export const DialogClose = DialogPrimitive.Close
export const DialogTrigger = DialogPrimitive.Trigger

interface DialogProps {
  open?: boolean
  onOpenChange?: (open: boolean) => void
  /** Optional element that opens the dialog (rendered with asChild). */
  trigger?: React.ReactNode
  title: React.ReactNode
  /** Keep the title for screen readers only. */
  titleHidden?: boolean
  description?: React.ReactNode
  footer?: React.ReactNode
  children?: React.ReactNode
  className?: string
  /** Where the panel sits: centred (default) or near the top, like a command palette. */
  align?: 'center' | 'top'
}

export function Dialog({
  open,
  onOpenChange,
  trigger,
  title,
  titleHidden,
  description,
  footer,
  children,
  className,
  align = 'center',
}: DialogProps) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      {trigger && <DialogPrimitive.Trigger asChild>{trigger}</DialogPrimitive.Trigger>}
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="ui-overlay fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px]" />
        <DialogPrimitive.Content
          className={cn(
            'ui-pop fixed left-1/2 z-50 w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 rounded-xl border border-line bg-surface p-5 shadow-xl focus:outline-none',
            align === 'top' ? 'top-16' : 'top-1/2 -translate-y-1/2',
            className,
          )}
        >
          <DialogPrimitive.Title className={titleHidden ? 'sr-only' : 'mb-1 text-sm font-semibold'}>
            {title}
          </DialogPrimitive.Title>
          {description ? (
            <DialogPrimitive.Description className="mb-4 text-xs text-muted">
              {description}
            </DialogPrimitive.Description>
          ) : (
            <DialogPrimitive.Description className="sr-only">{title}</DialogPrimitive.Description>
          )}
          {children}
          {footer && <div className="mt-5 flex justify-end gap-3">{footer}</div>}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

