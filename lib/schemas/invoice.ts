import { z } from 'zod'
import { dateField, qtyField, moneyField, pctField, unitField, optionalText, requiredText } from './common'
import { splitsField } from './payment'

const invoiceLineSchema = z.object({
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

export const invoiceSchema = z.object({
  partyId: z
    .string()
    .trim()
    .transform((v) => (v === '' ? undefined : v))
    .optional(),
  date: dateField('Invoice date'),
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
  placeOfSupplyState: z.string().min(1, 'Select a state'),
  isGst: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  notes: optionalText(500),
  /** E-way bill number (12 digits), printed on the invoice. */
  ewayBillNo: z
    .string()
    .trim()
    .transform((v) => (v === '' ? undefined : v))
    .optional()
    .pipe(z.string().regex(/^\d{12}$/, 'An e-way bill number has 12 digits').optional()),
  /** The sale order this invoice is raised against; the order's progress follows the invoice. */
  saleOrderId: z.string().trim().max(40).optional().transform((v) => (v ? v : undefined)),
  /** The estimate this invoice converts; it is marked accepted in the same transaction. */
  estimateId: z.string().trim().max(40).optional().transform((v) => (v ? v : undefined)),
  /** Delivery challans this invoice bills (comma-separated ids, all one customer); they become BILLED with it. */
  challanIds: z.string().trim().max(2000).optional().transform((v) => (v ? v.split(',').map((x) => x.trim()).filter(Boolean) : undefined)),
  /**
   * "Received now": a payment recorded together with the invoice. Optional, so offline-sync
   * payloads without these fields are unchanged. The payment is dated the invoice date.
   */
  receivedNow: z
    .enum(['1', 'true', ''])
    .optional()
    .transform((v) => v === '1' || v === 'true'),
  receivedAmount: z.union([z.string(), z.number()]).optional().transform((v) => (v === undefined || v === '' ? undefined : Number(v))),
  receivedMode: z.enum(['CASH', 'UPI', 'BANK', 'CHEQUE', 'OTHER']).optional().catch(undefined),
  receivedReference: z.string().trim().max(100).optional().transform((v) => (v ? v : undefined)),
  receivedAccountId: z.string().trim().max(40).optional().transform((v) => (v ? v : undefined)),
  /** Split payment lines (JSON) for "received/paid now"; when present they replace the single amount/mode fields. */
  splits: splitsField,
  /** Offline-draft UUID, so a retried sync returns the same invoice instead of a duplicate. */
  clientId: z.string().trim().max(100).optional().transform((v) => (v ? v : undefined)),
  lines: z
    .string()
    .transform((v, ctx) => {
      try {
        return JSON.parse(v)
      } catch {
        ctx.addIssue({ code: 'custom', message: 'Invoice lines were malformed' })
        return z.NEVER
      }
    })
    .pipe(z.array(invoiceLineSchema).min(1, 'Add at least one item to the invoice')),
})

export type InvoiceInput = z.infer<typeof invoiceSchema>
export type InvoiceLineInput = z.infer<typeof invoiceLineSchema>
