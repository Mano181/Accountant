export const GST_STATES: { code: string; name: string }[] = [
  { code: '01', name: 'Jammu & Kashmir' },
  { code: '02', name: 'Himachal Pradesh' },
  { code: '03', name: 'Punjab' },
  { code: '04', name: 'Chandigarh' },
  { code: '05', name: 'Uttarakhand' },
  { code: '06', name: 'Haryana' },
  { code: '07', name: 'Delhi' },
  { code: '08', name: 'Rajasthan' },
  { code: '09', name: 'Uttar Pradesh' },
  { code: '10', name: 'Bihar' },
  { code: '11', name: 'Sikkim' },
  { code: '12', name: 'Arunachal Pradesh' },
  { code: '13', name: 'Nagaland' },
  { code: '14', name: 'Manipur' },
  { code: '15', name: 'Mizoram' },
  { code: '16', name: 'Tripura' },
  { code: '17', name: 'Meghalaya' },
  { code: '18', name: 'Assam' },
  { code: '19', name: 'West Bengal' },
  { code: '20', name: 'Jharkhand' },
  { code: '21', name: 'Odisha' },
  { code: '22', name: 'Chhattisgarh' },
  { code: '23', name: 'Madhya Pradesh' },
  { code: '24', name: 'Gujarat' },
  { code: '26', name: 'Dadra and Nagar Haveli and Daman and Diu' },
  { code: '27', name: 'Maharashtra' },
  { code: '29', name: 'Karnataka' },
  { code: '30', name: 'Goa' },
  { code: '31', name: 'Lakshadweep' },
  { code: '32', name: 'Kerala' },
  { code: '33', name: 'Tamil Nadu' },
  { code: '34', name: 'Puducherry' },
  { code: '35', name: 'Andaman and Nicobar Islands' },
  { code: '36', name: 'Telangana' },
  { code: '37', name: 'Andhra Pradesh' },
  { code: '38', name: 'Ladakh' },
  { code: '97', name: 'Other Territory' },
]

export const STATE_CODES = GST_STATES.map((s) => s.code) as [string, ...string[]]

export function stateName(code: string | null | undefined): string {
  if (!code) return '-'
  return GST_STATES.find((s) => s.code === code)?.name ?? '-'
}

export function stateLabel(code: string | null | undefined): string {
  if (!code) return '-'
  const name = stateName(code)
  if (name === '-') return '-'
  return `${code} - ${name}`
}

export const GST_RATES = [0, 0.25, 3, 5, 12, 18, 28] as const

export const UNITS = [
  'PCS', 'NOS', 'KGS', 'GMS', 'LTR', 'MLT', 'MTR', 'CMS',
  'BOX', 'BAG', 'BTL', 'DOZ', 'PAC', 'SET', 'TON', 'SQF',
  'SQM', 'HRS', 'DAY', 'ROL',
] as const

export type Unit = (typeof UNITS)[number]

export const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/

const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'

/** The 15th character of a GSTIN, calculated from the first 14 (the GST check-digit algorithm). */
export function gstinCheckChar(first14: string): string {
  let sum = 0
  for (let i = 0; i < 14; i++) {
    const product = GSTIN_CHARS.indexOf(first14[i]) * (i % 2 === 0 ? 1 : 2)
    sum += Math.floor(product / 36) + (product % 36)
  }
  return GSTIN_CHARS[(36 - (sum % 36)) % 36]
}

/** Format, a known state code and the check digit must all be right. */
export function isValidGstin(gstin: string): boolean {
  const g = gstin.toUpperCase()
  return GSTIN_REGEX.test(g) && STATE_CODES.includes(g.slice(0, 2) as never) && gstinCheckChar(g.slice(0, 14)) === g[14]
}

export function stateCodeFromGstin(gstin: string): string {
  return gstin.slice(0, 2)
}
