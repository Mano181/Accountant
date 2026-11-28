import { z } from 'zod'
import { GSTIN_REGEX, STATE_CODES, UNITS, isValidGstin } from '../states'

export function optionalText(max = 500) {
  return z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? undefined : v))
    .optional()
}

export function requiredText(label: string, max = 200) {
  return z
    .string()
    .trim()
    .min(1, `${label} is required`)
    .max(max)
}

export function moneyField(label: string) {
  return z
    .union([z.string(), z.number()])
    .transform((v) => Number(v))
    .pipe(
      z
        .number()
        .finite()
        .min(0)
        .max(99_999_999_999.99)
        .refine(
          (n) => {
            const decimals = String(n).split('.')[1] ?? ''
            return decimals.length <= 2
          },
          `${label} can have at most 2 decimal places`,
        ),
    )
}

export function qtyField(label = 'Quantity') {
  return z
    .union([z.string(), z.number()])
    .transform((v) => Number(v))
    .pipe(
      z
        .number()
        .finite()
        .gt(0, `${label} must be greater than zero`)
        .max(99_999_999.999),
    )
}

export function stockField() {
  return z
    .union([z.string(), z.number()])
    .transform((v) => Number(v))
    .pipe(
      z
        .number()
        .finite()
        .min(0)
        .max(99_999_999.999),
    )
}

export function optionalMoneyField() {
  return z
    .union([z.string(), z.number(), z.null(), z.undefined()])
    .transform((v) => {
      if (v === '' || v === null || v === undefined) return undefined
      return Number(v)
    })
    .pipe(
      z
        .number()
        .finite()
        .min(0)
        .max(99_999_999_999.99)
        .optional(),
    )
}

export function optionalStockField() {
  return z
    .union([z.string(), z.number(), z.null(), z.undefined()])
    .transform((v) => {
      if (v === '' || v === null || v === undefined) return undefined
      return Number(v)
    })
    .pipe(
      z
        .number()
        .finite()
        .min(0)
        .max(99_999_999.999)
        .optional(),
    )
}

export function pctField() {
  return z
    .union([z.string(), z.number()])
    .transform((v) => Number(v))
    .pipe(z.number().finite().min(0).max(100))
}

export function gstinField() {
  return optionalText(15).pipe(
    z
      .string()
      .transform((v) => v.toUpperCase())
      .refine((v) => GSTIN_REGEX.test(v), 'Enter a valid 15-character GSTIN')
      .refine(
        (v) => !GSTIN_REGEX.test(v) || isValidGstin(v),
        'This GSTIN does not pass the check-digit test. Please re-check it.',
      )
      .optional(),
  )
}

export function stateCodeField() {
  return z.enum(STATE_CODES, { error: 'Select a state' })
}

export function unitField() {
  return z.enum(UNITS).default('PCS')
}

export function phoneField() {
  return optionalText(20).pipe(
    z
      .string()
      .refine((v) => /^[0-9+\-\s()]{6,20}$/.test(v), 'Enter a valid phone number')
      .optional(),
  )
}

export function emailField() {
  return optionalText(200).pipe(z.email('Enter a valid email address').optional())
}

export function dateField(label: string) {
  return z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, `${label} must be a valid date`)
    .transform((v, ctx) => {
      const d = new Date(`${v}T00:00:00.000Z`)
      if (isNaN(d.getTime())) {
        ctx.addIssue({ code: 'custom', message: `${label} must be a valid date` })
        return z.NEVER
      }
      return d
    })
}

export function cuidField() {
  return z.string().min(1, 'Required')
}
