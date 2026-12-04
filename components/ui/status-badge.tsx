import { Badge } from './badge'
import { statusInfo, type StatusKind } from '@/lib/status'

interface StatusBadgeProps {
  status: string
  /** Which document family the status belongs to; PARTIAL means different things on each. */
  kind?: StatusKind
  className?: string
}

export function StatusBadge({ status, kind = 'invoice', className }: StatusBadgeProps) {
  const { tone, label } = statusInfo(kind, status)
  return (
    <Badge tone={tone} className={className}>
      {label}
    </Badge>
  )
}
