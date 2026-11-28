import { z } from 'zod'
import {
  requiredText,
  optionalText,
  gstinField,
  phoneField,
  emailField,
  moneyField,
  optionalMoneyField,
} from './common'
import { STATE_CODES } from '../states'

export const partySchema = z
  .object({
    type: z.enum(['CUSTOMER', 'SUPPLIER', 'BOTH']).default('CUSTOMER'),
    name: requiredText('Party name', 150),
    phone: phoneField(),
    email: emailField(),
    gstin: gstinField(),
    stateCode: z
      .string()
      .trim()
      .transform((v) => (v === '' ? undefined : v))
      .pipe(z.enum(STATE_CODES).optional()),
    billingAddress: optionalText(500),
    openingBalance: moneyField('Opening balance').default(0),
    priceLevel: z.enum(['RETAIL', 'WHOLESALE']).default('RETAIL'),
    creditLimit: optionalMoneyField().optional(),
  })
  .refine(
    (d) => {
      if (!d.gstin || !d.stateCode) return true
      return d.gstin.slice(0, 2) === d.stateCode
    },
    { message: 'GSTIN does not match the selected state', path: ['gstin'] },
  )

export type PartyInput = z.infer<typeof partySchema>
