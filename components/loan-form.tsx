'use client'

import { useActionState } from 'react'
import { idleState, type ActionState } from '@/lib/action-result'
import { Button, Field, Input, Select, Textarea, Card, FormError } from './ui'

interface LoanFormProps {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>
  today: string
}

export function LoanForm({ action, today }: LoanFormProps) {
  const [state, formAction, pending] = useActionState(action, idleState)
  const errors = state.status === 'error' ? state.fieldErrors : undefined

  return (
    <form action={formAction} data-status={state.status} className="grid gap-5">
      <FormError message={state.status === 'error' ? state.message : undefined} />

      <Card className="p-5">
        <div className="grid gap-4">
          <Field label="Lender name" htmlFor="lenderName" error={errors?.lenderName} required>
            <Input id="lenderName" name="lenderName" placeholder="Bank or person name" autoFocus required />
          </Field>

          <div className="grid grid-cols-2 gap-4">
            <Field label="Principal amount (₹)" htmlFor="principalAmt" error={errors?.principalAmt} required>
              <Input id="principalAmt" name="principalAmt" type="number" step="0.01" min="0" required />
            </Field>
            <Field label="Interest rate (% per year)" htmlFor="interestRate" error={errors?.interestRate} required>
              <Input id="interestRate" name="interestRate" type="number" step="0.01" min="0" max="100" required />
            </Field>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <Field label="Disbursal date" htmlFor="disbursalDate" error={errors?.disbursalDate} required>
              <Input id="disbursalDate" name="disbursalDate" type="date" defaultValue={today} required />
            </Field>
            <Field label="Maturity date" htmlFor="maturityDate" error={errors?.maturityDate} hint="Optional.">
              <Input id="maturityDate" name="maturityDate" type="date" />
            </Field>
          </div>

          <Field label="EMI amount (₹)" htmlFor="emiAmt" error={errors?.emiAmt} hint="Optional.">
            <Input id="emiAmt" name="emiAmt" type="number" step="0.01" min="0" />
          </Field>

          <Field label="Notes" htmlFor="notes" hint="Optional.">
            <Textarea id="notes" name="notes" placeholder="Loan purpose, account number…" />
          </Field>
        </div>
      </Card>

      <Button type="submit" disabled={pending}>
        {pending ? 'Saving…' : 'Create loan'}
      </Button>
    </form>
  )
}

interface LoanPaymentFormProps {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>
  loanId: string
  today: string
}

export function LoanPaymentForm({ action, loanId, today }: LoanPaymentFormProps) {
  const [state, formAction, pending] = useActionState(action, idleState)
  const errors = state.status === 'error' ? state.fieldErrors : undefined

  return (
    <form action={formAction} data-status={state.status} className="grid gap-3">
      <FormError message={state.status === 'error' ? state.message : undefined} />
      <input type="hidden" name="loanId" value={loanId} />

      <Field label="Date" htmlFor="lp-date" error={errors?.date} required>
        <Input id="lp-date" name="date" type="date" defaultValue={today} required />
      </Field>
      <Field label="Amount (₹)" htmlFor="lp-amount" error={errors?.amount} required>
        <Input id="lp-amount" name="amount" type="number" step="0.01" min="0" required />
      </Field>
      <Field label="Type" htmlFor="lp-type" error={errors?.type}>
        <Select id="lp-type" name="type">
          <option value="EMI">EMI</option>
          <option value="INTEREST">Interest only</option>
          <option value="PRINCIPAL">Principal only</option>
          <option value="OTHER">Other</option>
        </Select>
      </Field>
      <Field label="Mode" htmlFor="lp-mode" error={errors?.mode}>
        <Select id="lp-mode" name="mode">
          <option value="BANK">Bank transfer</option>
          <option value="UPI">UPI</option>
          <option value="CHEQUE">Cheque</option>
          <option value="CASH">Cash</option>
          <option value="OTHER">Other</option>
        </Select>
      </Field>
      <Field label="Note" htmlFor="lp-note" hint="Optional.">
        <Input id="lp-note" name="note" type="text" placeholder="Reference or note" />
      </Field>

      <Button type="submit" disabled={pending}>
        {pending ? 'Saving…' : 'Record payment'}
      </Button>
      {state.status === 'success' && (
        <p className="text-sm text-positive">{state.message}</p>
      )}
    </form>
  )
}
