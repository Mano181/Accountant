'use client'

import { useActionState } from 'react'
import { idleState, type ActionState } from '@/lib/action-result'
import { Button, Field, Input, FormError } from './ui'

interface StockAdjustFormProps {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>
  currentQty: string
  unit: string
}

export function StockAdjustForm({ action, currentQty, unit }: StockAdjustFormProps) {
  const [state, formAction, pending] = useActionState(action, idleState)
  const errors = state.status === 'error' ? state.fieldErrors : undefined

  return (
    <form action={formAction} data-status={state.status} className="grid gap-4">
      <FormError
        message={state.status === 'error' && !errors ? state.message : undefined}
      />
      <Field
        label={`Counted quantity (${unit})`}
        htmlFor="countedQty"
        error={errors?.countedQty}
        className="w-40"
      >
        <Input
          id="countedQty"
          name="countedQty"
          type="number"
          step="0.001"
          min="0"
          defaultValue={currentQty}
        />
      </Field>
      {state.status === 'success' && state.message && (
        <p className="text-sm text-positive">{state.message}</p>
      )}
      <Button type="submit" variant="secondary" size="sm" disabled={pending}>
        {pending ? 'Updating…' : 'Update stock'}
      </Button>
    </form>
  )
}
