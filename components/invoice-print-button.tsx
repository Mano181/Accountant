'use client'

import { useState } from 'react'
import { Button } from './ui'

/**
 * Prints the invoice PDF (the same document as "Download PDF"), not the on-screen page.
 * The PDF is loaded into a hidden iframe and printed from there; if the browser refuses,
 * it opens in a new tab so it can be printed from the PDF viewer.
 */
export async function printInvoicePdf(invoiceId: string) {
  try {
    const res = await fetch(`/api/invoices/${invoiceId}/pdf`, { credentials: 'include' })
    if (!res.ok) throw new Error('pdf')
    const url = URL.createObjectURL(await res.blob())
    const frame = document.createElement('iframe')
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'
    frame.onload = () => {
      try {
        frame.contentWindow?.focus()
        frame.contentWindow?.print()
      } catch {
        window.open(url, '_blank')
      }
      // Keep the iframe long enough for the print dialog to read it.
      setTimeout(() => {
        frame.remove()
        URL.revokeObjectURL(url)
      }, 60_000)
    }
    frame.src = url
    document.body.appendChild(frame)
  } catch {
    window.open(`/api/invoices/${invoiceId}/pdf`, '_blank')
  }
}

export function InvoicePrintButton({ invoiceId }: { invoiceId: string }) {
  const [busy, setBusy] = useState(false)

  async function print() {
    setBusy(true)
    try {
      await printInvoicePdf(invoiceId)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Button variant="secondary" onClick={print} disabled={busy}>
      {busy ? 'Preparing…' : 'Print'}
    </Button>
  )
}
