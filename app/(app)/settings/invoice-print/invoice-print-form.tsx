'use client'

import { useActionState, useState } from 'react'
import { saveInvoicePrintAction } from './actions'
import { idleState } from '@/lib/action-result'
import { PRINT_ACCENTS, PRINT_PAPERS, PRINT_THEMES } from '@/lib/schemas/invoice-print'
import { Button, Card, CardHeader, Field, FormError, LinkButton, Textarea } from '@/components/ui'

interface Defaults {
  theme: string
  paper: string
  accent: string
  showHsn: boolean
  showDiscount: boolean
  showUnit: boolean
  showSignature: boolean
  showBank: boolean
  terms: string
}

const THEME_INFO: Record<(typeof PRINT_THEMES)[number], { label: string; hint: string }> = {
  CLASSIC: { label: 'Classic', hint: 'Boxed layout. The standard look.' },
  MODERN: { label: 'Modern', hint: 'Colour bar and header, soft table.' },
  COMPACT: { label: 'Compact', hint: 'Smaller type and tighter rows. More lines per page.' },
}

const FLAGS = [
  ['printShowHsn', 'showHsn', 'HSN column'],
  ['printShowDiscount', 'showDiscount', 'Discount % under each item'],
  ['printShowUnit', 'showUnit', 'Unit after the quantity'],
  ['printShowSignature', 'showSignature', 'Signature block (For … / Authorised signatory)'],
  ['printShowBank', 'showBank', 'Bank details and UPI QR'],
] as const

const choice =
  'flex cursor-pointer items-start gap-2 rounded-md border border-line bg-surface p-3 text-sm has-[:checked]:border-brand has-[:checked]:bg-canvas'

export function InvoicePrintForm({ defaults, previewId }: { defaults: Defaults; previewId: string }) {
  const [state, action, pending] = useActionState(saveInvoicePrintAction, idleState)
  const [theme, setTheme] = useState(defaults.theme)
  const [paper, setPaper] = useState(defaults.paper)
  const [accent, setAccent] = useState(defaults.accent)
  const errors = state.status === 'error' ? state.fieldErrors : undefined
  const preview = `/api/invoices/${previewId}/pdf?theme=${theme}&paper=${paper}&accent=${encodeURIComponent(accent)}`

  return (
    <form action={action} data-status={state.status} className="grid gap-6">
      <FormError message={state.status === 'error' && !errors ? state.message : undefined} />

      <Card>
        <CardHeader title="Theme" description="Classic keeps your invoices exactly as they print today." />
        <div className="grid gap-4 p-4">
          <div className="grid gap-3 sm:grid-cols-3">
            {PRINT_THEMES.map((t) => (
              <label key={t} className={choice}>
                <input type="radio" name="invoiceTheme" value={t} checked={theme === t} onChange={() => setTheme(t)} className="mt-0.5 accent-brand" />
                <span><span className="block font-medium">{THEME_INFO[t].label}</span><span className="text-xs text-muted">{THEME_INFO[t].hint}</span></span>
              </label>
            ))}
          </div>
          <fieldset className="grid gap-2">
            <legend className="text-sm font-medium">Accent colour</legend>
            <div className="flex flex-wrap gap-3">
              {PRINT_ACCENTS.map((a) => (
                <label key={a.value} className={choice + ' items-center'}>
                  <input type="radio" name="invoiceAccent" value={a.value} checked={accent === a.value} onChange={() => setAccent(a.value)} className="accent-brand" />
                  <span aria-hidden className="h-4 w-4 rounded-full border border-line" style={{ backgroundColor: a.value }} />
                  {a.label}
                </label>
              ))}
            </div>
            <p className="text-xs text-muted">Used by the Modern and Compact themes.</p>
          </fieldset>
          <fieldset className="grid gap-2">
            <legend className="text-sm font-medium">Paper size</legend>
            <div className="flex gap-3">
              {PRINT_PAPERS.map((p) => (
                <label key={p} className={choice + ' items-center'}>
                  <input type="radio" name="invoicePaper" value={p} checked={paper === p} onChange={() => setPaper(p)} className="accent-brand" />
                  {p === 'A4' ? 'A4' : 'A5 (half page, portrait)'}
                </label>
              ))}
            </div>
          </fieldset>
        </div>
      </Card>

      <Card>
        <CardHeader title="What to show" />
        <div className="grid gap-3 p-4">
          {FLAGS.map(([name, key, label]) => (
            <label key={name} className="flex items-center gap-2 text-sm">
              <input type="checkbox" name={name} defaultChecked={defaults[key]} className="h-4 w-4 accent-brand" />
              {label}
            </label>
          ))}
          <Field label="Terms and conditions" htmlFor="termsAndConditions" error={errors?.termsAndConditions} hint="Printed at the bottom of every invoice.">
            <Textarea id="termsAndConditions" name="termsAndConditions" maxLength={1000} defaultValue={defaults.terms} />
          </Field>
        </div>
      </Card>

      {state.status === 'success' && state.message && <p className="text-sm text-positive">{state.message}</p>}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <LinkButton href={preview} target="_blank" prefetch={false} variant="secondary">
          {previewId === 'sample' ? 'Preview with a sample invoice' : 'Preview with latest invoice'}
        </LinkButton>
        <Button type="submit" disabled={pending}>{pending ? 'Saving…' : 'Save'}</Button>
      </div>
    </form>
  )
}
