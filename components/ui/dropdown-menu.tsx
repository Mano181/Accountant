'use client'

import * as React from 'react'
import Link from 'next/link'
import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu'
import { cn } from '@/lib/utils'

export const DropdownMenu = DropdownMenuPrimitive.Root
export const DropdownMenuTrigger = DropdownMenuPrimitive.Trigger

export function DropdownMenuContent({
  className,
  align = 'end',
  sideOffset = 4,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Content>) {
  return (
    <DropdownMenuPrimitive.Portal>
      <DropdownMenuPrimitive.Content
        align={align}
        sideOffset={sideOffset}
        className={cn(
          'ui-pop z-50 min-w-44 rounded-md border border-line bg-surface py-1 shadow-lg focus:outline-none',
          className,
        )}
        {...props}
      />
    </DropdownMenuPrimitive.Portal>
  )
}

const itemStyles =
  'flex w-full cursor-pointer select-none items-center gap-2 px-3 py-2.5 text-sm text-ink outline-none data-[highlighted]:bg-canvas data-[disabled]:pointer-events-none data-[disabled]:opacity-50 sm:py-1.5'

export function DropdownMenuItem({
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Item>) {
  return <DropdownMenuPrimitive.Item className={cn(itemStyles, className)} {...props} />
}

interface DropdownMenuLinkItemProps {
  href: string
  children: React.ReactNode
  target?: string
  prefetch?: boolean
  className?: string
}

/** A menu row that navigates with next/link. */
export function DropdownMenuLinkItem({ href, children, target, prefetch, className }: DropdownMenuLinkItemProps) {
  return (
    <DropdownMenuPrimitive.Item asChild className={cn(itemStyles, className)}>
      <Link href={href} target={target} prefetch={prefetch}>
        {children}
      </Link>
    </DropdownMenuPrimitive.Item>
  )
}

export function DropdownMenuSeparator({
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Separator>) {
  return <DropdownMenuPrimitive.Separator className={cn('my-1 h-px bg-line', className)} {...props} />
}

export function DropdownMenuLabel({
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Label>) {
  return (
    <DropdownMenuPrimitive.Label
      className={cn('px-3 py-1.5 text-xs font-medium text-muted', className)}
      {...props}
    />
  )
}
