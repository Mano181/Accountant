'use client'

import { useEffect, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import type { SaveIntent } from '@/lib/save-intent'
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './ui'

const LABELS: Record<SaveIntent, string> = {
  save: 'Save',
  new: 'Save & new',
  print: 'Save & print',
  whatsapp: 'Save & WhatsApp',
}

interface Props {
  /** The extra choices on offer besides a plain save. */
  options: Exclude<SaveIntent, 'save'>[]
  /** localStorage key that remembers the last choice. */
  storageKey: string
  pending: boolean
  disabled?: boolean
  /** Label for a plain save, e.g. "Create invoice". */
  saveLabel?: string
}

/**
 * Primary save button with a menu of "Save & ..." choices. The choice travels as a hidden
 * `intent` field that is set only for the click that made it, so Ctrl/Cmd+S is always a plain save.
 * The last choice is remembered and becomes the primary button.
 */
export function SplitSaveButton({ options, storageKey, pending, disabled, saveLabel = 'Save' }: Props) {
  const intentRef = useRef<HTMLInputElement>(null)
  const [last, setLast] = useState<SaveIntent>('save')

  useEffect(() => {
    try {
      const v = localStorage.getItem(storageKey) as SaveIntent | null
      if (v && (v === 'save' || options.includes(v as never))) setLast(v)
    } catch {
      // storage unavailable: stay on a plain save
    }
  }, [storageKey]) // eslint-disable-line react-hooks/exhaustive-deps

  function submit(intent: SaveIntent, button: HTMLElement | null) {
    try { localStorage.setItem(storageKey, intent) } catch { /* ignore */ }
    setLast(intent)
    const form = (button?.closest('form') ?? intentRef.current?.form) as HTMLFormElement | null
    if (!form || !intentRef.current) return
    intentRef.current.value = intent
    form.requestSubmit()
    // The form data is read synchronously on submit; fall back to a plain save afterwards
    setTimeout(() => { if (intentRef.current) intentRef.current.value = 'save' }, 0)
  }

  const label = (i: SaveIntent) => (i === 'save' ? saveLabel : LABELS[i])
  const choices: SaveIntent[] = ['save', ...options]

  return (
    <div className="mt-4 flex w-full">
      <input ref={intentRef} type="hidden" name="intent" defaultValue="save" />
      <Button
        type="button"
        className="flex-1 rounded-r-none"
        disabled={disabled || pending}
        onClick={(e) => submit(last, e.currentTarget)}
      >
        {pending ? 'Saving…' : label(last)}
      </Button>
      {options.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              aria-label="More save options"
              className="rounded-l-none border-l border-brand-fg/30 px-2"
              disabled={disabled || pending}
            >
              <ChevronDown className="h-4 w-4" aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {choices.map((c) => (
              <DropdownMenuItem key={c} onSelect={() => submit(c, intentRef.current)}>
                {label(c)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  )
}
