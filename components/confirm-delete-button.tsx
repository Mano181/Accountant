'use client'

import { useState } from 'react'
import { Button, Dialog, DialogClose } from './ui'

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
  const [open, setOpen] = useState(false)

  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button type="button" variant={triggerVariant} size={triggerSize} disabled={disabled}>
          {triggerLabel}
        </Button>
      }
      title={title}
      description={description}
      footer={
        <>
          <DialogClose asChild>
            <Button type="button" variant="secondary" size="sm">{cancelLabel}</Button>
          </DialogClose>
          <form action={action}>
            {Object.entries(hiddenFields).map(([k, v]) => (
              <input key={k} type="hidden" name={k} value={v} />
            ))}
            <Button type="submit" variant="danger" size="sm">
              {confirmLabel}
            </Button>
          </form>
        </>
      }
    />
  )
}
