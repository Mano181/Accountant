import { z } from 'zod'
import { dateField, moneyField, optionalMoneyField, requiredText, optionalText } from './common'

export const EXPENSE_CATEGORIES = [
  'Rent',
  'Salary',
  'Electricity',
  'Transport',
  'Office supplies',
  'Marketing',
  'Repairs',
  'Other',
  // Paying GST to the government is not an expense: it reduces the GST you owe
  'GST payment',
] as const

export const expenseSchema = z
  .object({
  date: dateField('Date'),
  category: requiredText('Category', 60),
  amount: moneyField('Amount').pipe(z.number().gt(0, 'Amount must be greater than zero')),
  mode: z.enum(['CASH', 'UPI', 'BANK', 'CHEQUE', 'OTHER']).default('CASH'),
  note: optionalText(300),
  /** The GST included in `amount`, claimed as input credit instead of counted as a cost. */
  gstAmt: optionalMoneyField().optional(),
  /** The GST was charged as IGST (the seller is in another state). */
  isInterState: z.string().optional().transform((v) => v === 'on' || v === 'true' || v === '1'),
  })
  .refine((d) => (d.gstAmt ?? 0) <= d.amount, {
    path: ['gstAmt'],
    message: 'The GST cannot be more than the amount',
  })

export type ExpenseInput = z.infer<typeof expenseSchema>
