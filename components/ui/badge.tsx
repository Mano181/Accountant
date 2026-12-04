import * as React from 'react'
import { AlertCircle } from 'lucide-react'
import { cn } from '@/lib/utils'

export type BadgeTone = 'neutral' | 'brand' | 'positive' | 'warning' | 'danger'

const badgeToneClasses: Record<BadgeTone, string> = {
  neutral: 'bg-canvas text-muted',
  brand: 'bg-brand-tint text-brand-dark',
  positive: 'bg-positive-tint text-positive',
  warning: 'bg-warning-tint text-warning',
  danger: 'bg-danger-tint text-danger',
}

interface BadgeProps {
  tone?: BadgeTone
  children: React.ReactNode
  className?: string
}

/** The danger tone carries an icon so it never reads as the (also red) brand tone. */
export function Badge({ tone = 'neutral', children, className }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium',
        badgeToneClasses[tone],
        className,
      )}
    >
      {tone === 'danger' && <AlertCircle className="h-3 w-3" aria-hidden />}
      {children}
    </span>
  )
}
