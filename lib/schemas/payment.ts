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
