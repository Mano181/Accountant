import { z } from 'zod'
import { cuidField, dateField, qtyField, unitField, optionalText, requiredText } from './common'

const challanLineSchema = z.object({
  itemId: z.string().trim().transform((v) => (v === '' ? undefined : v)).optional(),
  description: requiredText('Description', 300),
  hsnCode: optionalText(10),
  qty: qtyField(),
  unit: unitField(),
})

/** A delivery challan: what was sent, to whom, how. No rates, no tax. */
export const challanSchema = z.object({
  partyId: cuidField(),
  date: dateField('Challan date'),
  vehicleNo: optionalText(20),
  transport: optionalText(120),
  notes: optionalText(500),
  lines: z
    .string()
    .transform((v, ctx) => {
      try {
        return JSON.parse(v)
      } catch {
        ctx.addIssue({ code: 'custom', message: 'Challan lines were malformed' })
        return z.NEVER
      }
    })
    .pipe(z.array(challanLineSchema).min(1, 'Add at least one item')),
})

export type ChallanInput = z.infer<typeof challanSchema>
