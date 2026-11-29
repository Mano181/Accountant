import { z } from 'zod'
import { dateField, moneyField, optionalText } from './common'

const positive = (label: string) => moneyField(label).refine((n) => n > 0, `${label} must be more than zero`)

/** Capital introduced, owner drawings, and other income: one amount into or out of a money account. */
export const moneyVoucherSchema = z
  .object({
    kind: z.enum(['CAPITAL_IN', 'DRAWINGS', 'OTHER_INCOME']),
    date: dateField('Date'),
    amount: positive('Amount'),
    accountId: z.string().trim().optional(),
    category: optionalText(60),
    narration: optionalText(200),
  })
  .refine((v) => v.kind !== 'OTHER_INCOME' || !!v.category, {
    path: ['category'],
    message: 'Say what the income was for',
  })

export const journalLineSchema = z.object({
  ledgerKey: z.string().trim().min(1),
  debit: moneyField('Debit'),
  credit: moneyField('Credit'),
})

/** A manual entry: two or more lines whose debits equal their credits. */
export const journalSchema = z.object({
  date: dateField('Date'),
  narration: z.string().trim().min(1, 'Say what this entry is for').max(200),
  lines: z.array(journalLineSchema).min(2, 'A journal entry needs at least two lines'),
})

export type JournalLineInput = z.infer<typeof journalLineSchema>
