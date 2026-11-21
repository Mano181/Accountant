'use client'

import { useRef } from 'react'
import { Button } from './ui'

interface ConfirmDeleteButtonProps {
  action: (formData: FormData) => Promise<void> | void
  hiddenFields: Record<string, string>
  triggerLabel: string
  triggerVariant?: 'danger' | 'ghost' | 'secondary'
  triggerSize?: 'sm' | 'md' | 'lg'
  title: string
  description: string
  confirmLabel: string
  cancelLabel?: string
  disabled?: boolean
}

export function ConfirmDeleteButton({
  action,
  hiddenFields,
  triggerLabel,
  triggerVariant = 'danger',
  triggerSize = 'sm',
  title,
  description,
  confirmLabel,
  cancelLabel = 'Keep',
  disabled,
}: ConfirmDeleteButtonProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const formRef = useRef<HTMLFormElement>(null)

  return (
    <>
      <Button
        type="button"
        variant={triggerVariant}
        size={triggerSize}
        disabled={disabled}
        onClick={() => dialogRef.current?.showModal()}
      >
        {triggerLabel}
      </Button>

      <dialog
        ref={dialogRef}
        className="rounded-lg border border-line bg-surface p-6 shadow-xl w-full max-w-sm backdrop:bg-black/40 backdrop:backdrop-blur-sm"
      >
        <h2 className="text-sm font-semibold mb-1">{title}</h2>
        <p className="text-xs text-muted mb-5">{description}</p>
        <div className="flex gap-3 justify-end">
          <form method="dialog">
            <Button type="submit" variant="secondary" size="sm">{cancelLabel}</Button>
          </form>
          <Button
            type="button"
            variant="danger"
            size="sm"
            onClick={() => formRef.current?.requestSubmit()}
          >
            {confirmLabel}
          </Button>
        </div>
        <form ref={formRef} action={action} className="hidden">
          {Object.entries(hiddenFields).map(([k, v]) => (
            <input key={k} type="hidden" name={k} value={v} />
          ))}
        </form>
      </dialog>
    </>
  )
}
