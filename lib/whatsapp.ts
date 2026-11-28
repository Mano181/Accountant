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
