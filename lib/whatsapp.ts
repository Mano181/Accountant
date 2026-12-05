import { formatINR, money } from './gst'

/**
 * Build a WhatsApp click-to-chat link. With a usable phone number the chat opens straight to
 * that customer; otherwise WhatsApp asks which contact to send to.
 * Indian numbers are normalised to country code 91.
 */
export function whatsappNumber(phone: string | null | undefined): string | null {
  if (!phone) return null
  const digits = phone.replace(/\D/g, '')
  if (digits.length === 10) return `91${digits}`
  if (digits.length === 11 && digits.startsWith('0')) return `91${digits.slice(1)}`
  if (digits.length === 12 && digits.startsWith('91')) return digits
  // Anything else is only accepted as an international number (E.164 allows up to 15 digits)
  if (phone.trim().startsWith('+') && digits.length >= 8 && digits.length <= 15) return digits
  return null
}

export function whatsappLink(phone: string | null | undefined, text: string): string {
  const number = whatsappNumber(phone)
  return `https://wa.me/${number ?? ''}?text=${encodeURIComponent(text)}`
}

type Amount = Parameters<typeof formatINR>[0]

/** The "Invoice … for ₹… from …" message shared by the invoice page and the list's row menu. */
export function invoiceWhatsappUrl(
  invoice: {
    number: string
    total: Amount
    amountPaid: Amount
    dueDate: Date | null
    party: { name: string; phone: string | null } | null
  },
  businessName: string,
): string {
  const due = money(invoice.total).minus(money(invoice.amountPaid))
  return whatsappLink(
    invoice.party?.phone,
    `Invoice ${invoice.number} for ₹${formatINR(invoice.total)} from ${businessName}` +
      (invoice.party?.name ? ` to ${invoice.party.name}` : '') +
      (due.greaterThan(0) ? `. Balance due: ₹${formatINR(due)}` : '. Paid, thank you') +
      (invoice.dueDate ? `. Due date: ${invoice.dueDate.toLocaleDateString('en-IN')}` : '') +
      '.',
  )
}
