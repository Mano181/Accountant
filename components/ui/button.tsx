import * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import Link, { type LinkProps } from 'next/link'
import { cn } from '@/lib/utils'

export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 rounded-md text-sm font-medium whitespace-nowrap transition-colors disabled:pointer-events-none disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand',
  {
    variants: {
      variant: {
        primary: 'bg-brand text-brand-fg hover:bg-brand-dark',
        secondary: 'border border-line-strong bg-surface text-ink hover:bg-canvas',
        ghost: 'text-muted hover:bg-canvas hover:text-ink',
        danger: 'bg-danger text-danger-fg hover:opacity-90',
      },
      size: {
        xs: 'ui-btn-xs h-11 px-2 text-xs sm:h-6',
        sm: 'ui-btn-sm h-11 px-3 sm:h-8',
        md: 'ui-btn-md h-11 px-4 sm:h-9',
        lg: 'h-11 px-5 text-base',
        icon: 'h-11 w-11 sm:h-9 sm:w-9',
      },
    },
    defaultVariants: {
      variant: 'primary',
      size: 'md',
    },
  },
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  /** Optional leading icon (e.g. a lucide icon element), rendered before the label. */
  icon?: React.ReactNode
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, icon, children, ...props }, ref) => (
    <button
      ref={ref}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    >
      {icon}
      {children}
    </button>
  ),
)
Button.displayName = 'Button'

export interface LinkButtonProps
  extends LinkProps,
    VariantProps<typeof buttonVariants> {
  className?: string
  children?: React.ReactNode
  target?: string
  prefetch?: boolean
  icon?: React.ReactNode
}

export function LinkButton({ className, variant, size, icon, children, ...props }: LinkButtonProps) {
  // Prefetching an API route would run the whole export just by showing the button
  const isApi = typeof props.href === 'string' && props.href.startsWith('/api/')
  return (
    <Link
      prefetch={isApi ? false : undefined}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    >
      {icon}
      {children}
    </Link>
  )
}
