'use client'

import { useActionState } from 'react'
import { createBusinessAction } from './actions'
import { idleState } from '@/lib/action-result'
import { BusinessFields } from '@/components/business-fields'
import { Button, Card, FormError } from '@/components/ui'

export function OnboardingForm() {
  const [state, action, pending] = useActionState(createBusinessAction, idleState)
  const errors = state.status === 'error' ? state.fieldErrors : undefined

  return (
    <Card className="p-6">
      <form action={action} data-status={state.status} className="grid gap-5">
        <FormError
          message={state.status === 'error' && !errors ? state.message : undefined}
        />
        <BusinessFields errors={errors} />
        <div className="flex justify-end">
          <Button type="submit" disabled={pending}>
            {pending ? 'Creating…' : 'Create business'}
          </Button>
        </div>
      </form>
    </Card>
  )
}
