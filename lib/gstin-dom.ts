import { STATE_CODES } from './states'

/**
 * When a GSTIN is typed, its first two digits are the state: select that state in the form's
 * #stateCode dropdown so the user doesn't have to. Only runs in the browser.
 */
export function syncStateFromGstin(gstin: string): void {
  const code = gstin.slice(0, 2)
  if (code.length < 2 || !STATE_CODES.includes(code)) return
  const select = document.getElementById('stateCode') as HTMLSelectElement | null
  if (select && select.value !== code) select.value = code
}
