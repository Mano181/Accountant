import { z } from 'zod'
import { optionalText } from './common'

export const PRINT_THEMES = ['CLASSIC', 'MODERN', 'COMPACT'] as const
export const PRINT_PAPERS = ['A4', 'A5'] as const
export const PRINT_ACCENTS = [
  { value: '#c8102e', label: 'Red' },
  { value: '#1d4ed8', label: 'Blue' },
  { value: '#15803d', label: 'Green' },
  { value: '#374151', label: 'Charcoal' },
] as const

// A checkbox is "on" when ticked and missing from the form otherwise
const flag = z.preprocess((v) => v === 'on' || v === 'true' || v === true, z.boolean())

export const invoicePrintSchema = z.object({
  invoiceTheme: z.enum(PRINT_THEMES),
  invoicePaper: z.enum(PRINT_PAPERS),
  invoiceAccent: z.enum(PRINT_ACCENTS.map((a) => a.value) as [string, ...string[]]),
  printShowHsn: flag,
  printShowDiscount: flag,
  printShowUnit: flag,
  printShowSignature: flag,
  printShowBank: flag,
  termsAndConditions: optionalText(1000),
})

export type InvoicePrintInput = z.infer<typeof invoicePrintSchema>
