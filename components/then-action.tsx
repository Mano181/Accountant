'use client'

import { useEffect, useRef } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { printInvoicePdf } from './invoice-print-button'
import { shareDocument, type ShareDocumentOptions } from '@/lib/share-document'

/**
 * Runs the "then" step of a split save once, on the detail page the save landed on
 * (`?then=print` or `?then=whatsapp`), and strips the param so a refresh doesn't repeat it.
 */
export function ThenAction({ invoiceId, whatsappUrl, share }: { invoiceId: string; whatsappUrl: string; share: Omit<ShareDocumentOptions, 'whatsappUrl' | 'fallback'> }) {
  const router = useRouter()
  const pathname = usePathname()
  const done = useRef(false)

  useEffect(() => {
    if (done.current) return
    const params = new URLSearchParams(window.location.search)
    const then = params.get('then')
    if (then !== 'print' && then !== 'whatsapp') return
    done.current = true
    params.delete('then')
    router.replace(params.size > 0 ? `${pathname}?${params}` : pathname, { scroll: false })

    if (then === 'print') {
      void printInvoicePdf(invoiceId)
    } else {
      const options = { ...share, whatsappUrl }
      // Sharing a file needs a tap, which we don't have here: try, and fall back to a button
      void shareDocument({ ...options, fallback: false }).then((result) => {
        if (result === 'shared' || result === 'cancelled') return
        if (result === 'unsupported' && window.open(whatsappUrl, '_blank')) return
        toast('Invoice saved.', {
          action: { label: 'Share PDF', onClick: () => void shareDocument(options) },
        })
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once; `share` is rebuilt every render
  }, [invoiceId, whatsappUrl, pathname, router])

  return null
}
