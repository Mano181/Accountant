'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from './ui'
import { shareDocument, type ShareDocumentOptions } from '@/lib/share-document'

/** Share the document's PDF: the phone's share sheet where there is one, else download and open WhatsApp. */
export function ShareDocumentButton({
  label = 'Share',
  variant = 'primary',
  ...options
}: ShareDocumentOptions & { label?: string; variant?: 'primary' | 'secondary' }) {
  const [busy, setBusy] = useState(false)

  async function share() {
    setBusy(true)
    try {
      const result = await shareDocument(options)
      if (result === 'downloaded') toast('PDF saved. Attach it in the WhatsApp chat that opened.')
      else if (result === 'failed') toast.error('Could not prepare the PDF. Try Download PDF instead.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Button variant={variant} onClick={share} disabled={busy}>
      {busy ? 'Preparing…' : label}
    </Button>
  )
}
