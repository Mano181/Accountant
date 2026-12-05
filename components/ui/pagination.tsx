import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button, LinkButton } from './button'

interface PaginationBarProps {
  page: number
  pageSize: number
  total: number
  /** Base URL path, e.g. "/invoices". Page param is appended as ?page=N */
  basePath: string
  /** Extra query params to preserve (e.g. q, status) */
  extraParams?: Record<string, string>
}

export function PaginationBar({ page, pageSize, total, basePath, extraParams }: PaginationBarProps) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  if (totalPages <= 1) return null

  const prev = page > 1 ? page - 1 : null
  const next = page < totalPages ? page + 1 : null

  const from = (page - 1) * pageSize + 1
  const to = Math.min(page * pageSize, total)

  function pageHref(p: number) {
    const params = new URLSearchParams(extraParams)
    params.set('page', String(p))
    return `${basePath}?${params.toString()}`
  }

  return (
    <div className="flex items-center justify-between px-4 py-3 text-sm text-muted border-t border-line">
      <span className="money">
        {from}–{to} of {total}
      </span>
      <nav aria-label="Pagination" className="flex gap-2">
        {prev ? (
          <LinkButton href={pageHref(prev)} variant="secondary" size="sm">
            <ChevronLeft className="h-4 w-4" /> Prev
          </LinkButton>
        ) : (
          <Button variant="secondary" size="sm" disabled aria-disabled="true"><ChevronLeft className="h-4 w-4" /> Prev</Button>
        )}
        {next ? (
          <LinkButton href={pageHref(next)} variant="secondary" size="sm">
            Next <ChevronRight className="h-4 w-4" />
          </LinkButton>
        ) : (
          <Button variant="secondary" size="sm" disabled aria-disabled="true">Next <ChevronRight className="h-4 w-4" /></Button>
        )}
      </nav>
    </div>
  )
}
