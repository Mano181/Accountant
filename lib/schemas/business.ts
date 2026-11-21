import { z } from 'zod'
import { requiredText, optionalText, gstinField, stateCodeField, phoneField, emailField } from './common'

const prefixField = z
  .string()
  .trim()
  .max(12, 'Keep the prefix to 12 characters or fewer')
  .regex(/^[A-Za-z0-9/-]*$/, 'Use only letters, numbers, - and /')
  .default('INV-')

const nonGstPrefixField = z
  .string()
  .trim()
  .max(12, 'Keep the prefix to 12 characters or fewer')
  .regex(/^[A-Za-z0-9/-]*$/, 'Use only letters, numbers, - and /')
  .default('BOS-')

export const businessSchema = z
  .object({
    name: requiredText('Business name', 150),
    gstin: gstinField(),
    stateCode: stateCodeField(),
    address: optionalText(500),
    phone: phoneField(),
    email: emailField(),
    invoicePrefix: prefixField,
    nonGstPrefix: nonGstPrefixField,
    defaultPaymentTermsDays: z.coerce.number().int().min(0).max(365).optional(),
  })
  .refine(
    (d) => {
      if (!d.gstin) return true
      return d.gstin.slice(0, 2) === d.stateCode
    },
    { message: 'GSTIN does not match the selected state', path: ['gstin'] },
  )
  .refine(
    (d) => {
      const gst = d.invoicePrefix || 'INV-'
      const nonGst = d.nonGstPrefix || 'BOS-'
      // One prefix must not be the other followed only by digits
      if (gst === nonGst) return false
      const escapeForRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      if (new RegExp(`^${escapeForRegex(gst)}\\d*$`).test(nonGst)) return false
      if (new RegExp(`^${escapeForRegex(nonGst)}\\d*$`).test(gst)) return false
      return true
    },
    {
      message: 'Use a prefix that differs from the GST invoice prefix',
      path: ['nonGstPrefix'],
    },
  )

export type BusinessInput = z.infer<typeof businessSchema>
