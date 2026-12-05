import * as React from 'react'

interface PageHeaderProps {
  title: string
  description?: React.ReactNode
  /** Shown beside the title, e.g. a status badge. */
  badge?: React.ReactNode
  action?: React.ReactNode
  /** Optional trail shown above the title (e.g. "Sales / Invoices"). */
  breadcrumb?: React.ReactNode
}

export function PageHeader({ title, description, action, breadcrumb, badge }: PageHeaderProps) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        {breadcrumb && <div className="mb-1 text-xs text-muted">{breadcrumb}</div>}
        {badge ? (
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
            {badge}
          </div>
        ) : (
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        )}
        {description && (
          <p className="mt-0.5 text-sm text-muted">{description}</p>
        )}
      </div>
      {action && <div>{action}</div>}
    </div>
  )
}
