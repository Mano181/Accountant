import type { BadgeTone } from '@/components/ui/badge'

/** Status families. PARTIAL is "part paid" on a bill, "partly billed" on an order. */
export type StatusKind = 'invoice' | 'estimate' | 'note' | 'order' | 'challan'

interface StatusInfo {
  tone: BadgeTone
  label: string
}

/** The single status → tone and label map for every document badge. */
const STATUS: Record<StatusKind, Record<string, StatusInfo>> = {
  invoice: {
    PAID: { tone: 'positive', label: 'Paid' },
    PARTIAL: { tone: 'warning', label: 'Part paid' },
    UNPAID: { tone: 'danger', label: 'Unpaid' },
    CANCELLED: { tone: 'neutral', label: 'Cancelled' },
  },
  estimate: {
    DRAFT: { tone: 'neutral', label: 'Draft' },
    SENT: { tone: 'brand', label: 'Sent' },
    ACCEPTED: { tone: 'positive', label: 'Accepted' },
    EXPIRED: { tone: 'neutral', label: 'Expired' },
  },
  challan: {
    OPEN: { tone: 'warning', label: 'Open' },
    BILLED: { tone: 'positive', label: 'Billed' },
    CANCELLED: { tone: 'neutral', label: 'Cancelled' },
  },
  note: {
    ISSUED: { tone: 'warning', label: 'Issued' },
    PARTIAL: { tone: 'warning', label: 'Partial' },
    APPLIED: { tone: 'positive', label: 'Applied' },
  },
  order: {
    OPEN: { tone: 'warning', label: 'Open' },
    PARTIAL: { tone: 'brand', label: 'Partly billed' },
    CLOSED: { tone: 'positive', label: 'Completed' },
    CANCELLED: { tone: 'neutral', label: 'Cancelled' },
  },
}

export function statusInfo(kind: StatusKind, status: string): StatusInfo {
  return STATUS[kind][status] ?? { tone: 'neutral', label: status }
}
