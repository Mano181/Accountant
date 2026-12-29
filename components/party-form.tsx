'use client'

import { useActionState } from 'react'
import { idleState, type ActionState } from '@/lib/action-result'
import { GST_STATES } from '@/lib/states'
import { Button, Field, Input, Select, Textarea, FormError, HelpHint } from './ui'
import { syncStateFromGstin } from '@/lib/gstin-dom'

interface PartyFormProps {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>
  submitLabel: string
  defaults?: {
    type?: string
    name?: string
    phone?: string
    email?: string
    gstin?: string
    stateCode?: string
    billingAddress?: string
    openingBalance?: string
    priceLevel?: string
    creditLimit?: string
  }
}

export function PartyForm({ action, submitLabel, defaults }: PartyFormProps) {
  const [state, formAction, pending] = useActionState(action, idleState)
  const errors = state.status === 'error' ? state.fieldErrors : undefined

  return (
    <form action={formAction} data-status={state.status} className="grid gap-4">
      <FormError
        message={state.status === 'error' && !errors ? state.message : undefined}
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Type" htmlFor="type" error={errors?.type}>
          <Select id="type" name="type" defaultValue={defaults?.type ?? 'CUSTOMER'}>
            <option value="CUSTOMER">Customer</option>
            <option value="SUPPLIER">Supplier</option>
            <option value="BOTH">Both</option>
          </Select>
        </Field>

        <Field label="Name" htmlFor="name" error={errors?.name} required>
          <Input
            id="name"
            name="name"
            maxLength={150}
            placeholder="Kumar Stores"
            defaultValue={defaults?.name ?? ''}
            autoFocus={!defaults}
            required
          />
        </Field>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Phone" htmlFor="phone" error={errors?.phone}>
          <Input
            id="phone"
            name="phone"
            type="tel"
            defaultValue={defaults?.phone ?? ''}
          />
        </Field>

        <Field label="Email" htmlFor="email" error={errors?.email}>
          <Input
            id="email"
            name="email"
            type="email"
            defaultValue={defaults?.email ?? ''}
          />
        </Field>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field
          label="State"
          htmlFor="stateCode"
          error={errors?.stateCode}
          hint="Sets the place of supply on new invoices."
        >
          <Select
            id="stateCode"
            name="stateCode"
            defaultValue={defaults?.stateCode ?? ''}
          >
            <option value="">Not specified</option>
            {GST_STATES.map((s) => (
              <option key={s.code} value={s.code}>
                {s.code} - {s.name}
              </option>
            ))}
          </Select>
        </Field>

        <Field
          label={<>GSTIN<HelpHint text="The customer's or supplier's 15-character GST number. Leave it blank for someone who is not GST-registered." /></>}
          htmlFor="gstin"
          error={errors?.gstin}
          hint="Optional."
        >
          <Input
            id="gstin"
            name="gstin"
            maxLength={15}
            className="uppercase"
            defaultValue={defaults?.gstin ?? ''}
            onInput={(e) => syncStateFromGstin(e.currentTarget.value.toUpperCase())}
          />
        </Field>
      </div>

      <Field label="Billing address" htmlFor="billingAddress" error={errors?.billingAddress}>
        <Textarea
          id="billingAddress"
          name="billingAddress"
          maxLength={500}
          defaultValue={defaults?.billingAddress ?? ''}
        />
      </Field>

      <Field
        label="Opening balance"
        htmlFor="openingBalance"
        error={errors?.openingBalance}
        hint="Amount they already owed you when you started using Accountant."
        className="sm:max-w-xs"
      >
        <Input
          id="openingBalance"
          name="openingBalance"
          type="number"
          step="0.01"
          min="0"
          defaultValue={defaults?.openingBalance ?? '0'}
        />
      </Field>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field
          label="Price level"
          htmlFor="priceLevel"
          error={errors?.priceLevel}
          hint="Wholesale customers get each item's wholesale price when you bill them."
        >
          <Select id="priceLevel" name="priceLevel" defaultValue={defaults?.priceLevel ?? 'RETAIL'}>
            <option value="RETAIL">Retail</option>
            <option value="WHOLESALE">Wholesale</option>
          </Select>
        </Field>

        <Field
          label="Credit limit"
          htmlFor="creditLimit"
          error={errors?.creditLimit}
          hint="Optional. You are warned when a bill takes them over this."
        >
          <Input
            id="creditLimit"
            name="creditLimit"
            type="number"
            step="0.01"
            min="0"
            defaultValue={defaults?.creditLimit ?? ''}
          />
        </Field>
      </div>

      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending ? `${submitLabel}…` : submitLabel}
        </Button>
      </div>
    </form>
  )
}
