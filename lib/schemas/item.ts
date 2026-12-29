import { z } from 'zod'
import { UNITS } from '../states'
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
  // A bigger unit it is also sold in; checked together by packError()
  packUnit: z.union([z.literal(''), z.enum(UNITS)]).transform((v) => v || undefined).optional(),
  packSize: optionalStockField().optional(),
  packPrice: optionalMoneyField().optional(),
  salePrice: moneyField('Sale price'),
  wholesalePrice: optionalMoneyField().optional(),
  category: optionalText(60),
  purchasePrice: optionalMoneyField().optional(), // left out of the form for staff
  gstRatePct: pctField().default(0),
  openingStock: stockField().default(0),
  lowStockAt: optionalStockField(),
})

export const itemUpdateSchema = itemSchema.omit({ openingStock: true, packUnit: true, packSize: true, packPrice: true })

/** The two-units form on an item's page. */
export const itemUnitsSchema = itemSchema.pick({ unit: true, packUnit: true, packSize: true, packPrice: true }).extend({ salePrice: optionalMoneyField().optional() })

export type ItemInput = z.infer<typeof itemSchema>
export type ItemUpdateInput = z.infer<typeof itemUpdateSchema>
