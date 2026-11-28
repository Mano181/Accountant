import { z } from 'zod'
import {
  requiredText,
  optionalText,
  moneyField,
  optionalMoneyField,
  stockField,
  optionalStockField,
  pctField,
  unitField,
} from './common'

const hsnField = () =>
  optionalText(8).pipe(
    z
      .string()
      .refine((v) => /^[0-9]{4,8}$/.test(v), 'HSN/SAC must be 4 to 8 digits')
      .optional(),
  )

export const itemSchema = z.object({
  name: requiredText('Item name', 150),
  hsnCode: hsnField(),
  barcode: optionalText(50),
  unit: unitField(),
  salePrice: moneyField('Sale price'),
  wholesalePrice: optionalMoneyField().optional(),
  category: optionalText(60),
  purchasePrice: optionalMoneyField(),
  gstRatePct: pctField().default(0),
  openingStock: stockField().default(0),
  lowStockAt: optionalStockField(),
})

export const itemUpdateSchema = itemSchema.omit({ openingStock: true })

export type ItemInput = z.infer<typeof itemSchema>
export type ItemUpdateInput = z.infer<typeof itemUpdateSchema>
