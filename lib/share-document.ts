export interface ShareDocumentOptions {
  /** Same-origin PDF route. */
  pdfUrl: string
  filename: string
  title: string
  /** The message that goes with the file. */
  text: string
  /** Chat link used when the browser can't share files (desktop). */
  whatsappUrl: string
  /** Set false where there is no user gesture (a post-save step): never download or open a window. */
  fallback?: boolean
}

/**
 * shared: the share sheet took the PDF. cancelled: the person closed it. downloaded: the browser can't
 * share files, so the PDF was saved and the customer's chat opened. blocked: share needs a tap.
 * unsupported: no file sharing and fallback is off. failed: the PDF couldn't be fetched.
 */
export type ShareResult = 'shared' | 'cancelled' | 'downloaded' | 'blocked' | 'unsupported' | 'failed'

/** Share the real PDF through the phone's share sheet (WhatsApp attaches it); else download it and open WhatsApp. */
export async function shareDocument(o: ShareDocumentOptions): Promise<ShareResult> {
  let file: File
  try {
    const res = await fetch(o.pdfUrl, { credentials: 'include' })
    if (!res.ok) return 'failed'
    file = new File([await res.blob()], o.filename, { type: 'application/pdf' })
  } catch {
    return 'failed'
  }

  if (typeof navigator !== 'undefined' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: o.title, text: o.text })
      return 'shared'
    } catch (e) {
      const name = e instanceof DOMException ? e.name : ''
      if (name === 'AbortError') return 'cancelled'
      if (name === 'NotAllowedError') return 'blocked'
      return 'failed'
    }
  }

  if (o.fallback === false) return 'unsupported'
  const url = URL.createObjectURL(file)
  const a = document.createElement('a')
  a.href = url
  a.download = o.filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
  window.open(o.whatsappUrl, '_blank')
  return 'downloaded'
}
