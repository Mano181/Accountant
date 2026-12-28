'use client'

import { Info } from 'lucide-react'
import { Tooltip } from './tooltip'

/** A small ⓘ next to jargon (HSN, place of supply, GSTIN…). Opens on hover, focus or tap. */
export function HelpHint({ text }: { text: string }) {
  return (
    <span className="-my-1 ml-1 inline-block align-middle">
      <Tooltip content={text} side="bottom">
        <button
          type="button"
          aria-label={text}
          className="relative inline-flex h-5 w-5 items-center justify-center rounded-full text-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-brand before:absolute before:-inset-2.5"
        >
          <Info className="h-3.5 w-3.5" aria-hidden />
        </button>
      </Tooltip>
    </span>
  )
}
