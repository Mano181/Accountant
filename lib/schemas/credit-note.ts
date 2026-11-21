import { z } from 'zod'
import { cuidField, dateField, qtyField, moneyField, pctField, unitField, optionalText, requiredText, stateCodeField } from './common'

const creditNoteLineSchema = z.object({
  itemId: z
    .string()
    .trim()
    .transform((v) => (v === '' ? undefined : v))
    .optional(),
  description: requiredText('Description', 300),
  hsnCode: optionalText(10),
  qty: qtyField(),
  unit: unitField(),
  rate: moneyField('Rate'),
  gstRatePct: pctField().default(0),
})

export const creditNoteSchema = z.object({
  partyId: cuidField(),
  date: dateField('Credit note date'),
  placeOfSupplyState: stateCodeField(),
  reason: optionalText(500),
  isGst: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  lines: z
    .string()
    .transform((v, ctx) => {
      try {
        return JSON.parse(v)
      } catch {
        ctx.addIssue({ code: 'custom', message: 'Lines were malformed' })
        return z.NEVER
      }
    })
    .pipe(z.array(creditNoteLineSchema).min(1, 'Add at least one item')),
})

export type CreditNoteInput = z.infer<typeof creditNoteSchema>
export type CreditNoteLineInput = z.infer<typeof creditNoteLineSchema>
