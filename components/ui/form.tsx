import * as React from 'react'
import { cn } from '@/lib/utils'

export const inputStyles =
  'h-11 sm:h-9 w-full rounded-md border border-line-strong bg-surface px-3 text-base sm:text-sm text-ink placeholder:text-muted focus-visible:outline-2 focus-visible:outline-offset-[-1px] focus-visible:outline-brand disabled:bg-canvas disabled:text-muted'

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
  const autoId = React.useId()
  const child = React.isValidElement<Record<string, unknown>>(children) ? children : null
  const id = htmlFor ?? (child?.props.id as string | undefined) ?? autoId
  const noteId = error || hint ? `${id}-note` : undefined
  const control = child
    ? React.cloneElement(child, {
        id,
        ...(noteId && !child.props['aria-describedby'] ? { 'aria-describedby': noteId } : {}),
        ...(error && child.props['aria-invalid'] === undefined ? { 'aria-invalid': true } : {}),
      })
    : children
  return (
    <div className={cn('grid content-start gap-1.5', className)}>
      <label htmlFor={id} className="text-sm font-medium">
        {label}
        {required && <span className="text-danger"> *</span>}
      </label>
      {control}
      {error ? (
        <p id={noteId} role="alert" className="text-xs text-danger">
          {error}
        </p>
      ) : hint ? (
        <p id={noteId} className="text-xs text-muted">{hint}</p>
      ) : null}
    </div>
  )
}

export function FormError({ message }: { message?: string }) {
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
