import * as React from 'react'
import Link from 'next/link'
import { cn } from '@/lib/utils'
import { Card } from './card'

interface StatCardProps {
  label: string
  value: React.ReactNode
  hint?: React.ReactNode
  /** Makes the whole card a link. */
  href?: string
  /** Slot for a trend arrow, sparkline or delta. */
  trend?: React.ReactNode
  className?: string
}

export function StatCard({ label, value, hint, href, trend, className }: StatCardProps) {
  const body = (
    <div className="p-3 sm:p-4">
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-medium text-muted">{label}</p>
        {trend && <div className="hidden sm:block">{trend}</div>}
      </div>
      <p className="money mt-1 text-lg font-semibold tracking-tight sm:text-xl">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
    </div>
  )
  return (
    <Card className={cn(href && 'transition-colors hover:border-line-strong', className)}>
      {href ? (
        <Link href={href} className="block rounded-lg focus-visible:outline-2 focus-visible:outline-brand">
          {body}
        </Link>
      ) : (
        body
      )}
    </Card>
  )
}
