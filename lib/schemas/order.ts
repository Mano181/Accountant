import { z } from 'zod'
import { cuidField, dateField, qtyField, moneyField, pctField, unitField, optionalText, requiredText } from './common'

const lineBase = {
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
}

const optionalDate = (label: string) =>
  z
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
            ctx.addIssue({ code: 'custom', message: `${label} must be a valid date` })
            return z.NEVER
          }
          return d
        })
        .optional(),
    )

function linesField<T extends z.ZodType>(what: string, line: T) {
  return z
    .string()
    .transform((v, ctx) => {
      try {
        return JSON.parse(v)
      } catch {
        ctx.addIssue({ code: 'custom', message: `${what} lines were malformed` })
        return z.NEVER
      }
    })
    .pipe(z.array(line).min(1, 'Add at least one item'))
}

export const saleOrderSchema = z.object({
  partyId: cuidField(),
  date: dateField('Order date'),
  expectedDate: optionalDate('Expected by'),
  isGst: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
  notes: optionalText(500),
  lines: linesField('Order', z.object({ ...lineBase, discountPct: pctField().default(0) })),
})

export const purchaseOrderSchema = z.object({
  partyId: cuidField(),
  date: dateField('Order date'),
  expectedDate: optionalDate('Expected by'),
  notes: optionalText(500),
  lines: linesField('Order', z.object(lineBase)),
})

export type SaleOrderInput = z.infer<typeof saleOrderSchema>
export type PurchaseOrderInput = z.infer<typeof purchaseOrderSchema>
