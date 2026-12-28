import type { PaymentMode } from '@prisma/client'
import { dateRangeFilter } from './csv'

export const PAYMENT_MODES = ['CASH', 'UPI', 'BANK', 'CHEQUE', 'OTHER'] as const satisfies readonly PaymentMode[]

/** Filters of the Money in and Money out lists; "all matching" moves use the same ones. */
export interface PaymentFilters { q?: string; from?: string; to?: string; mode?: string }

/** The where clause of both lists (customer and supplier payments share these columns). */
export function paymentListWhere(businessId: string, { q, from, to, mode }: PaymentFilters) {
  const picked = PAYMENT_MODES.find((m) => m === mode)
  return {
    businessId,
    ...dateRangeFilter(new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) })),
    ...(picked ? { mode: picked } : {}),
    ...(q ? {
      OR: [
        { party: { name: { contains: q, mode: 'insensitive' as const } } },
        { reference: { contains: q, mode: 'insensitive' as const } },
      ],
    } : {}),
  }
}
