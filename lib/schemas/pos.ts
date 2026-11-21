import { z } from 'zod'

const posLineSchema = z.object({
  itemId: z.string().min(1),
  description: z.string().min(1).max(300),
  hsnCode: z.string().max(10).optional(),
  qty: z.number().gt(0).max(99_999_999.999),
  unit: z.string().min(1),
  rate: z.number().min(0).max(99_999_999_999.99),
  discountPct: z.number().min(0).max(100).default(0),
  gstRatePct: z.number().min(0).max(100).default(0),
})

const tenderSchema = z.object({
  mode: z.enum(['CASH', 'UPI']),
  amount: z.number().gt(0).max(99_999_999_999.99),
  reference: z.string().max(100).optional(),
})

export const posSaleSchema = z.object({
  partyId: z.string().min(1).optional(),
  placeOfSupplyState: z.string().min(1),
  isGst: z.boolean().default(true),
  lines: z.array(posLineSchema).min(1, 'Add at least one item'),
  tenders: z.array(tenderSchema).min(1, 'Add at least one payment'),
})

export type PosSaleInput = z.infer<typeof posSaleSchema>
export type PosLine = z.infer<typeof posLineSchema>
export type PosTender = z.infer<typeof tenderSchema>
