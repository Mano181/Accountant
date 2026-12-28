import { z } from 'zod'
import Decimal from 'decimal.js'
import { cuidField, dateField } from './common'

const moneyAmount = z
  .union([z.string(), z.number()])
  .transform((v) => Number(v))
  .pipe(z.number('Enter an amount').finite().gt(0, 'Enter an amount above zero').max(99_999_999_999.99, 'That amount is too large'))

const paymentMode = z.enum(['CASH', 'UPI', 'BANK', 'CHEQUE', 'OTHER']).default('CASH')

/** One mode line of a split payment: e.g. 3,000 in cash, 3,200 by UPI. */
export const splitSchema = z.object({
  mode: z.enum(['CASH', 'UPI', 'BANK', 'CHEQUE', 'OTHER']),
  amount: moneyAmount,
  reference: z.string().trim().max(100).optional().transform((v) => (v ? v : undefined)),
  accountId: z.string().trim().max(40).optional().transform((v) => (v ? v : undefined)),
})

/** 1 to 4 lines; each is saved as its own payment. Duplicates are fine (two UPI accounts). */
export const splitsSchema = z
  .array(splitSchema)
  .min(1, 'Enter the amount')
  .max(4, 'At most 4 payment lines')

export type PaymentSplit = z.infer<typeof splitSchema>

/** The `splits` form field: JSON text, empty or absent when the form used the single mode/amount fields. */
export const splitsField = z
  .string()
  .optional()
  .transform((v, ctx) => {
    if (!v) return undefined
    try {
      return JSON.parse(v) as unknown
    } catch {
      ctx.addIssue({ code: 'custom', message: 'The payment lines could not be read' })
      return z.NEVER
    }
  })
  .pipe(splitsSchema.optional())

export function splitsTotal(splits: PaymentSplit[]): Decimal {
  return splits.reduce((s, x) => s.plus(new Decimal(x.amount)), new Decimal(0)).toDecimalPlaces(2)
}

const MODE_WORD = { CASH: 'Cash', UPI: 'UPI', BANK: 'Bank', CHEQUE: 'Cheque', OTHER: 'Other' } as const

/** "Cash 3000.00, UPI 3200.00" for audit summaries. */
export function describeSplits(splits: PaymentSplit[]): string {
  return splits.map((s) => `${MODE_WORD[s.mode]} ${new Decimal(s.amount).toFixed(2)}`).join(', ')
}

export type SplitRead =
  | { ok: true; splits: PaymentSplit[] | null; raw: Record<string, unknown> }
  | { ok: false; message: string }

/**
 * Read the optional `splits` field of a payment form. When present, `raw.amount`/`raw.mode`/
 * `raw.reference` are replaced by the total and first line so the existing single-payment
 * schemas still validate; `splits` is null for the legacy single-mode form.
 */
export function readSplits(raw: Record<string, unknown>): SplitRead {
  const text = raw.splits
  if (typeof text !== 'string' || !text) return { ok: true, splits: null, raw }
  const parsed = splitsField.safeParse(text)
  if (!parsed.success || !parsed.data) return { ok: false, message: parsed.success ? 'Enter the amount' : (parsed.error.issues[0]?.message ?? 'Check the payment lines') }
  const splits = parsed.data
  return {
    ok: true,
    splits,
    raw: { ...raw, amount: splitsTotal(splits).toFixed(2), mode: splits[0].mode, reference: splits[0].reference ?? '' },
  }
}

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

/** Change a payment already recorded. The party stays; to change that, delete it and record it again. */
export const editPaymentSchema = z.object({
  date: dateField('Payment date'),
  amount: moneyAmount,
  mode: z.enum(['CASH', 'UPI', 'BANK', 'CHEQUE', 'OTHER']),
  reference: z.string().trim().max(100).optional(),
  accountId: z.string().trim().max(40).optional(),
})
export type EditPaymentInput = z.infer<typeof editPaymentSchema>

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
