'use client'

import { useEffect, useRef } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { printInvoicePdf } from './invoice-print-button'

/**
 * Runs the "then" step of a split save once, on the detail page the save landed on
 * (`?then=print` or `?then=whatsapp`), and strips the param so a refresh doesn't repeat it.
 */
export function ThenAction({ invoiceId, whatsappUrl }: { invoiceId: string; whatsappUrl: string }) {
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
    } else if (!window.open(whatsappUrl, '_blank')) {
      // A popup blocker stopped it (we are not inside a click): offer a click instead
      toast('Invoice saved.', { action: { label: 'Open WhatsApp', onClick: () => window.open(whatsappUrl, '_blank') } })
    }
  }, [invoiceId, whatsappUrl, pathname, router])

  return null
}
