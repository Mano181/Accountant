import { z } from 'zod'
import { dateField, moneyField, requiredText, optionalText } from './common'

export const EXPENSE_CATEGORIES = [
  'Rent',
  'Salary',
  'Electricity',
  'Transport',
  'Office supplies',
  'Marketing',
  'Repairs',
  'Other',
] as const

export const expenseSchema = z.object({
  date: dateField('Date'),
  category: requiredText('Category', 60),
  amount: moneyField('Amount').pipe(z.number().gt(0, 'Amount must be greater than zero')),
  mode: z.enum(['CASH', 'UPI', 'BANK', 'CHEQUE', 'OTHER']).default('CASH'),
  note: optionalText(300),
})

export type ExpenseInput = z.infer<typeof expenseSchema>
