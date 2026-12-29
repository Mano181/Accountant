'use client'

import { useActionState, useState } from 'react'
import { type ActionState, idleState } from '@/lib/action-result'
import { useFormGuard } from '@/components/use-form-guard'
import { formatINR } from '@/lib/gst'
import { Button, Field, FormError, Input, Select } from './ui'

interface AccountOption { key: string; name: string; group: string }
interface Line { key: number; ledgerKey: string; debit: string; credit: string }

const GROUP_LABEL: Record<string, string> = { ASSET: 'Assets', LIABILITY: 'Liabilities', EQUITY: 'Capital', INCOME: 'Income', EXPENSE: 'Expenses' }
let nextKey = 1
const blank = (): Line => ({ key: nextKey++, ledgerKey: '', debit: '', credit: '' })

export function JournalForm({ today, accounts, action }: {
  today: string
  accounts: AccountOption[]
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>
}) {
  const [state, formAction, pending] = useActionState(action, idleState)
  const formRef = useFormGuard()
  const errors = state.status === 'error' ? state.fieldErrors : undefined
  const [lines, setLines] = useState<Line[]>([blank(), blank()])

  const set = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  const num = (v: string) => Number(v) || 0
  const debit = lines.reduce((t, l) => t + num(l.debit), 0)
  const credit = lines.reduce((t, l) => t + num(l.credit), 0)
  const diff = Math.round((debit - credit) * 100) / 100

  const payload = JSON.stringify(
    lines.filter((l) => l.ledgerKey).map((l) => ({ ledgerKey: l.ledgerKey, debit: l.debit || '0', credit: l.credit || '0' })),
  )

  return (
    <form ref={formRef} action={formAction} data-status={state.status} className="grid gap-4">
      <FormError message={state.status === 'error' ? state.message : undefined} />
      <input type="hidden" name="lines" value={payload} />
      <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
        <Field label="Date" htmlFor="date" error={errors?.date} required>
          <Input id="date" name="date" type="date" defaultValue={today} required />
        </Field>
        <Field label="What is this entry for?" htmlFor="narration" error={errors?.narration} required>
          <Input id="narration" name="narration" maxLength={200} required autoFocus />
        </Field>
      </div>

      <div className="grid gap-3">
        {lines.map((l, i) => (
          <div key={l.key} className="grid gap-2 rounded-md border border-line p-3 md:grid-cols-[1fr_8rem_8rem_auto] md:items-end">
            <Field label={`Account ${i + 1}`} htmlFor={`acct-${l.key}`}>
              <Select id={`acct-${l.key}`} value={l.ledgerKey} onChange={(e) => set(l.key, { ledgerKey: e.target.value })}>
                <option value="">Choose…</option>
                {Object.keys(GROUP_LABEL).map((g) => (
                  <optgroup key={g} label={GROUP_LABEL[g]}>
                    {accounts.filter((a) => a.group === g).map((a) => <option key={a.key} value={a.key}>{a.name}</option>)}
                  </optgroup>
                ))}
              </Select>
            </Field>
            <Field label="Debit" htmlFor={`dr-${l.key}`}>
              <Input id={`dr-${l.key}`} type="number" step="0.01" min="0" value={l.debit} onChange={(e) => set(l.key, { debit: e.target.value, credit: e.target.value ? '' : l.credit })} />
            </Field>
            <Field label="Credit" htmlFor={`cr-${l.key}`}>
              <Input id={`cr-${l.key}`} type="number" step="0.01" min="0" value={l.credit} onChange={(e) => set(l.key, { credit: e.target.value, debit: e.target.value ? '' : l.debit })} />
            </Field>
            <Button type="button" variant="ghost" size="sm" disabled={lines.length <= 2} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>Remove</Button>
          </div>
        ))}
        <div>
          <Button type="button" variant="secondary" size="sm" onClick={() => setLines((ls) => [...ls, blank()])}>Add a line</Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <span>Debits ₹{formatINR(debit)} · Credits ₹{formatINR(credit)}</span>
        <span className={diff === 0 && debit > 0 ? 'font-medium text-positive' : 'font-medium text-danger'} role="status">
          {diff === 0 ? (debit > 0 ? '✓ Balanced' : 'Enter amounts') : `Out by ₹${formatINR(Math.abs(diff))}`}
        </span>
      </div>
      <Button type="submit" disabled={pending || diff !== 0 || debit <= 0}>{pending ? 'Saving…' : 'Post entry'}</Button>
    </form>
  )
}
