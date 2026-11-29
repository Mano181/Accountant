import { z } from 'zod'
import { cuidField, dateField } from './common'

const moneyAmount = z
  .union([z.string(), z.number()])
  .transform((v) => Number(v))
  .pipe(z.number().finite().gt(0).max(99_999_999_999.99))

const paymentMode = z.enum(['CASH', 'UPI', 'BANK', 'CHEQUE', 'OTHER']).default('CASH')

/** Record payment against a single invoice (from invoice detail page). */
export const paymentSchema = z.object({
  invoiceId: cuidField(),
  date: dateField('Payment date'),
  amount: moneyAmount,
  mode: paymentMode,
  reference: z.string().trim().max(100).optional(),
})

/** Record payment for a party with optional inline allocations. */
export const partyPaymentSchema = z.object({
  partyId: cuidField(),
  date: dateField('Payment date'),
  amount: moneyAmount,
  mode: paymentMode,
  reference: z.string().trim().max(100).optional(),
})

export type PaymentInput = z.infer<typeof paymentSchema>
export type PartyPaymentInput = z.infer<typeof partyPaymentSchema>

/** Write off part of what a customer owes as a bad debt: no money moves. */
export const writeOffSchema = z.object({
  partyId: cuidField(),
  date: dateField('Date'),
  amount: moneyAmount,
  note: z.string().trim().max(200).optional(),
})

/** A discount the supplier allows on a payment: zero or more, empty means none. */
export const discountSchema = z
  .union([z.string(), z.number()])
  .transform((v) => (v === '' ? 0 : Number(v)))
  .pipe(z.number().finite().min(0).max(99_999_999_999.99))

/** A cheque given to a supplier is "issued" until it clears; other modes have no cheque status. */
export function supplierCheque(mode: string, reference?: string | null) {
  return mode === 'CHEQUE'
    ? { chequeStatus: 'ISSUED' as const, chequeNo: reference ?? null }
    : { chequeStatus: null, chequeNo: null }
}
