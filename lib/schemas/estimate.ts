import { z } from 'zod'
import { cuidField, dateField, qtyField, moneyField, pctField, unitField, optionalText, requiredText } from './common'

const estimateLineSchema = z.object({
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
  discountPct: pctField().default(0),
  gstRatePct: pctField().default(0),
})

export const estimateSchema = z.object({
  /** An estimate or a proforma invoice (own number series). Only read when creating. */
  kind: z.enum(['ESTIMATE', 'PROFORMA']).default('ESTIMATE'),
  partyId: cuidField(),
  date: dateField('Estimate date'),
  validUntil: z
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
            ctx.addIssue({ code: 'custom', message: 'Valid until must be a valid date' })
            return z.NEVER
          }
          return d
        })
        .optional(),
    ),
  isGst: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  notes: optionalText(500),
  lines: z
    .string()
    .transform((v, ctx) => {
      try {
        return JSON.parse(v)
      } catch {
        ctx.addIssue({ code: 'custom', message: 'Estimate lines were malformed' })
        return z.NEVER
      }
    })
    .pipe(z.array(estimateLineSchema).min(1, 'Add at least one item')),
})

export type EstimateInput = z.infer<typeof estimateSchema>
export type EstimateLineInput = z.infer<typeof estimateLineSchema>
