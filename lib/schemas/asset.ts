import { z } from 'zod'
import { dateField, moneyField, requiredText, optionalText } from './common'

export const assetSchema = z.object({
  name: requiredText('Name', 150),
  date: dateField('Bought on'),
  cost: moneyField('Cost').refine((n) => n > 0, 'Cost must be more than zero'),
  ratePct: z
    .union([z.string(), z.number()])
    .transform((v) => Number(v))
    .pipe(z.number().finite().min(0).max(100)),
  method: z.enum(['WDV', 'SLM']).default('WDV'),
  accountId: z.string().trim().optional(),
  notes: optionalText(300),
})
