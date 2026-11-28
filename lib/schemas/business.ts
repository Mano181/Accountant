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
    // Printed on invoices so customers can pay
    bankName: optionalText(100),
    bankAccountNo: optionalText(30).pipe(
      z.string().regex(/^[0-9A-Za-z -]{6,30}$/, 'Enter a valid account number').optional(),
    ),
    bankIfsc: optionalText(11).pipe(
      z
        .string()
        .transform((v) => v.toUpperCase())
        .refine((v) => /^[A-Z]{4}0[A-Z0-9]{6}$/.test(v), 'IFSC is 11 characters, like HDFC0001234')
        .optional(),
    ),
    upiId: optionalText(100).pipe(
      z.string().regex(/^[A-Za-z0-9._-]{2,}@[A-Za-z0-9]{2,}$/, 'UPI ID looks like name@bank').optional(),
    ),
    termsAndConditions: optionalText(1000),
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
