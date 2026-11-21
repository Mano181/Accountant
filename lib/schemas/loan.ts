import { z } from 'zod'
import { dateField, moneyField, optionalText, optionalMoneyField } from './common'

export const loanSchema = z.object({
  lenderName: z.string().trim().min(1, 'Lender name is required').max(200),
  principalAmt: moneyField('Principal amount'),
  interestRate: z
    .union([z.string(), z.number()])
    .transform((v) => Number(v))
    .pipe(z.number().finite().min(0).max(100)),
  disbursalDate: dateField('Disbursal date'),
  maturityDate: z
    .string()
    .trim()
    .transform((v) => (v === '' ? undefined : v))
    .optional()
    .pipe(
      z
        .string()
        .transform((v, ctx) => {
          const d = new Date(`${v}T00:00:00.000Z`)
          if (isNaN(d.getTime())) {
            ctx.addIssue({ code: 'custom', message: 'Maturity date must be a valid date' })
            return z.NEVER
          }
          return d
        })
        .optional(),
    ),
  emiAmt: optionalMoneyField(),
  notes: optionalText(500),
})

export const loanPaymentSchema = z.object({
  loanId: z.string().min(1, 'Required'),
  date: dateField('Payment date'),
  amount: moneyField('Amount'),
  type: z.enum(['EMI', 'INTEREST', 'PRINCIPAL', 'OTHER']),
  mode: z.enum(['CASH', 'BANK', 'UPI', 'CHEQUE', 'OTHER']),
  note: optionalText(300),
})

export type LoanInput = z.infer<typeof loanSchema>
export type LoanPaymentInput = z.infer<typeof loanPaymentSchema>
