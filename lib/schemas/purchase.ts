import { z } from 'zod'
import { cuidField, dateField, qtyField, moneyField, pctField, unitField, optionalText, requiredText } from './common'
import { splitsField } from './payment'

const purchaseLineSchema = z.object({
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

export const purchaseSchema = z.object({
  partyId: cuidField(),
  billNo: requiredText('Supplier bill number', 50),
  date: dateField('Bill date'),
  dueDate: z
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
            ctx.addIssue({ code: 'custom', message: 'Due date must be a valid date' })
            return z.NEVER
          }
          return d
        })
        .optional(),
    ),
  notes: optionalText(500),
  /** The purchase order this bill is received against; the order's progress follows the bill. */
  purchaseOrderId: z.string().trim().max(40).optional().transform((v) => (v ? v : undefined)),
  /** The buyer pays the tax under reverse charge (GSTR-3B 3.1(d)). */
  reverseCharge: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  /** "Paid now": a payment to the supplier recorded together with the bill, dated the bill date. */
  paidNow: z
    .enum(['1', 'true', ''])
    .optional()
    .transform((v) => v === '1' || v === 'true'),
  paidAmount: z.union([z.string(), z.number()]).optional().transform((v) => (v === undefined || v === '' ? undefined : Number(v))),
  paidMode: z.enum(['CASH', 'UPI', 'BANK', 'CHEQUE', 'OTHER']).optional().catch(undefined),
  paidReference: z.string().trim().max(100).optional().transform((v) => (v ? v : undefined)),
  paidAccountId: z.string().trim().max(40).optional().transform((v) => (v ? v : undefined)),
  /** Split payment lines (JSON) for "received/paid now"; when present they replace the single amount/mode fields. */
  splits: splitsField,
  lines: z
    .string()
    .transform((v, ctx) => {
      try {
        return JSON.parse(v)
      } catch {
        ctx.addIssue({ code: 'custom', message: 'Purchase lines were malformed' })
        return z.NEVER
      }
    })
    .pipe(z.array(purchaseLineSchema).min(1, 'Add at least one item to the purchase')),
})

export const purchasePaymentSchema = z.object({
  purchaseId: cuidField(),
  date: dateField('Payment date'),
  amount: z
    .union([z.string(), z.number()])
    .transform((v) => Number(v))
    .pipe(z.number().finite().gt(0).max(99_999_999_999.99)),
  mode: z.enum(['CASH', 'UPI', 'BANK', 'CHEQUE', 'OTHER']).default('CASH'),
  reference: z.string().trim().max(100).optional(),
})

export const supplierPaymentSchema = purchasePaymentSchema
  .omit({ purchaseId: true })
  .extend({ partyId: cuidField() })

export type PurchaseInput = z.infer<typeof purchaseSchema>
export type PurchasePaymentInput = z.infer<typeof purchasePaymentSchema>
export type SupplierPaymentInput = z.infer<typeof supplierPaymentSchema>
