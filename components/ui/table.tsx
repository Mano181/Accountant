import * as React from 'react'
import Link from 'next/link'
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react'
import { cn } from '@/lib/utils'

export function Table({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLTableElement>) {
  return (
    <div className="overflow-x-auto">
      <table
        className={cn('w-full border-collapse text-sm [&_tbody_tr]:transition-colors [&_tbody_tr:hover]:bg-canvas/70', className)}
        {...props}
      >
        {children}
      </table>
    </div>
  )
}

interface ThProps extends React.ThHTMLAttributes<HTMLTableCellElement> {
  numeric?: boolean
}

export function Th({ numeric, className, children, ...props }: ThProps) {
  return (
    <th
      className={cn(
        'sticky top-0 z-10 border-b border-line-strong bg-canvas px-3 py-2 text-left text-xs font-semibold text-muted',
        numeric && 'text-right',
        className,
      )}
      {...props}
    >
      {children}
    </th>
  )
}

interface TdProps extends React.TdHTMLAttributes<HTMLTableCellElement> {
  numeric?: boolean
}

export function Td({ numeric, className, children, ...props }: TdProps) {
  return (
    <td
      className={cn(
        'border-b border-line px-3 py-2 align-middle',
        numeric && 'money text-right',
        className,
      )}
      {...props}
    >
      {children}
    </td>
  )
}

interface SortableHeaderProps {
  label: string
  column: string
  sort?: string
  dir?: string
  basePath: string
  extraParams?: Record<string, string>
  numeric?: boolean
}

export function SortableHeader({ label, column, sort, dir, basePath, extraParams, numeric }: SortableHeaderProps) {
  const active = sort === column
  const nextDir = active && dir !== 'desc' ? 'desc' : 'asc'
  const params = new URLSearchParams({ ...(extraParams ?? {}), sort: column, dir: nextDir })
  return (
    <Th numeric={numeric} aria-sort={active ? (dir === 'desc' ? 'descending' : 'ascending') : 'none'}>
      <Link href={`${basePath}?${params}`} className={cn('inline-flex items-center gap-1 hover:text-ink', active && 'text-ink')}>
        {label}
        {active ? (
          dir === 'desc' ? <ArrowDown className="h-3 w-3" aria-hidden /> : <ArrowUp className="h-3 w-3" aria-hidden />
        ) : (
          <ArrowUpDown className="h-3 w-3 opacity-60" aria-hidden />
        )}
      </Link>
    </Th>
  )
}
