import * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import Link, { type LinkProps } from 'next/link'
import { cn } from '@/lib/utils'
import { Info } from 'lucide-react'

// ---------- Button ----------

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 rounded-md text-sm font-medium transition-colors disabled:pointer-events-none disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand',
  {
    variants: {
      variant: {
        primary: 'bg-brand text-white hover:bg-brand-dark',
        secondary: 'border border-line bg-surface text-ink hover:bg-canvas',
        ghost: 'text-muted hover:bg-canvas hover:text-ink',
        danger: 'bg-danger text-white hover:opacity-90',
      },
      size: {
        sm: 'h-11 px-3 sm:h-8',
        md: 'h-11 px-4 sm:h-9',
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
    VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, ...props }, ref) => (
    <button
      ref={ref}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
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
}

export function LinkButton({ className, variant, size, ...props }: LinkButtonProps) {
  return (
    <Link
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  )
}

// ---------- Form inputs ----------

export const inputStyles =
  'h-11 sm:h-9 w-full rounded-md border border-line bg-surface px-3 text-base sm:text-sm text-ink placeholder:text-muted focus-visible:outline-2 focus-visible:outline-offset-[-1px] focus-visible:outline-brand disabled:bg-canvas disabled:text-muted'

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, ...props }, ref) => (
  <input ref={ref} className={cn(inputStyles, className)} {...props} />
))
Input.displayName = 'Input'

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => (
  <textarea
    ref={ref}
    className={cn(inputStyles, 'h-auto min-h-20 py-2', className)}
    {...props}
  />
))
Textarea.displayName = 'Textarea'

export const Select = React.forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement>
>(({ className, ...props }, ref) => (
  <select ref={ref} className={cn(inputStyles, 'pr-8', className)} {...props} />
))
Select.displayName = 'Select'

// ---------- Help hint ----------

/** A small ⓘ next to jargon (HSN, place of supply, GSTIN…). Opens on hover, focus or tap. */
export function HelpHint({ text }: { text: string }) {
  return (
    <span className="group relative ml-1 inline-block align-middle">
      <button
        type="button"
        aria-label={text}
        className="inline-flex h-5 w-5 items-center justify-center rounded-full text-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-brand"
      >
        <Info className="h-3.5 w-3.5" aria-hidden />
      </button>
      <span
        role="tooltip"
        className="pointer-events-none absolute left-0 top-full z-30 mt-1 hidden w-60 rounded-md border border-line bg-surface p-2 text-xs font-normal text-ink shadow-lg group-focus-within:block group-hover:block"
      >
        {text}
      </span>
    </span>
  )
}

// ---------- Field ----------

interface FieldProps {
  label: React.ReactNode
  htmlFor?: string
  error?: string
  hint?: string
  required?: boolean
  className?: string
  children: React.ReactNode
}

export function Field({ label, htmlFor, error, hint, required, className, children }: FieldProps) {
  return (
    <div className={cn('grid gap-1.5', className)}>
      <label htmlFor={htmlFor} className="text-sm font-medium">
        {label}
        {required && <span className="text-danger"> *</span>}
      </label>
      {children}
      {error ? (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      ) : hint ? (
        <p className="text-xs text-muted">{hint}</p>
      ) : null}
    </div>
  )
}

// ---------- Card ----------

export function Card({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('rounded-lg border border-line bg-surface shadow-xs', className)}
      {...props}
    >
      {children}
    </div>
  )
}

interface CardHeaderProps {
  title: string
  description?: string
  action?: React.ReactNode
}

export function CardHeader({ title, description, action }: CardHeaderProps) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-line px-4 py-3">
      <div>
        <p className="text-sm font-semibold">{title}</p>
        {description && (
          <p className="mt-0.5 text-xs text-muted">{description}</p>
        )}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  )
}

// ---------- PageHeader ----------

interface PageHeaderProps {
  title: string
  description?: string
  action?: React.ReactNode
}

export function PageHeader({ title, description, action }: PageHeaderProps) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {description && (
          <p className="mt-0.5 text-sm text-muted">{description}</p>
        )}
      </div>
      {action && <div>{action}</div>}
    </div>
  )
}

// ---------- Badge ----------

type BadgeTone = 'neutral' | 'brand' | 'positive' | 'warning' | 'danger'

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

export function Badge({ tone = 'neutral', children, className }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium',
        badgeToneClasses[tone],
        className,
      )}
    >
      {children}
    </span>
  )
}

// ---------- Table ----------

export function Table({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLTableElement>) {
  return (
    <div className="overflow-x-auto">
      <table
        className={cn('w-full border-collapse text-sm', className)}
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
        'border-b border-line bg-canvas px-3 py-2 text-left text-xs font-medium text-muted',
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

// ---------- EmptyState ----------

interface EmptyStateProps {
  title: string
  description?: string
  action?: React.ReactNode
}

export function EmptyState({ title, description, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center py-12 text-center">
      <p className="font-medium">{title}</p>
      {description && (
        <p className="mt-1 text-sm text-muted">{description}</p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

// ---------- FormError ----------

interface FormErrorProps {
  message?: string
}

export function FormError({ message }: FormErrorProps) {
  if (!message) return null
  return (
    <div
      role="alert"
      className="rounded-md border border-danger/30 bg-danger-tint px-3 py-2 text-sm text-danger"
    >
      {message}
    </div>
  )
}

// ---------- PaginationBar ----------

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
      <div className="flex gap-2">
        {prev ? (
          <LinkButton href={pageHref(prev)} variant="secondary" size="sm">
            ← Prev
          </LinkButton>
        ) : (
          <span className="inline-flex h-11 items-center rounded-md border border-line px-3 text-sm opacity-40 cursor-not-allowed sm:h-8">
            ← Prev
          </span>
        )}
        {next ? (
          <LinkButton href={pageHref(next)} variant="secondary" size="sm">
            Next →
          </LinkButton>
        ) : (
          <span className="inline-flex h-11 items-center rounded-md border border-line px-3 text-sm opacity-40 cursor-not-allowed sm:h-8">
            Next →
          </span>
        )}
      </div>
    </div>
  )
}

// ---------- Skeleton ----------

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded bg-line/60', className)} aria-hidden />
}

// ---------- SortableHeader ----------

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
    <Th numeric={numeric}>
      <Link href={`${basePath}?${params}`} className={cn('inline-flex items-center gap-1 hover:text-ink', active && 'text-ink')}>
        {label}
        <span className="text-[10px]">{active ? (dir === 'desc' ? '↓' : '↑') : '↕'}</span>
      </Link>
    </Th>
  )
}
