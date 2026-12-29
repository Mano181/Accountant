'use client'

import { useActionState } from 'react'
import { updateBusinessAction } from './actions'
import { idleState } from '@/lib/action-result'
import { BusinessFields } from '@/components/business-fields'
import { BankFields } from '@/components/bank-fields'
import { Button, FormError } from '@/components/ui'
import type { ActiveBusiness } from '@/lib/tenant'

export function BusinessSettingsForm({
  business,
  bank,
}: {
  business: ActiveBusiness
  bank: { bankName: string; bankAccountNo: string; bankIfsc: string; upiId: string; termsAndConditions: string }
}) {
  const [state, action, pending] = useActionState(updateBusinessAction, idleState)
  const errors = state.status === 'error' ? state.fieldErrors : undefined

  return (
    <form action={action} data-status={state.status} className="grid gap-5">
      <FormError
        message={state.status === 'error' && !errors ? state.message : undefined}
      />
      <BusinessFields
        defaults={{
          name: business.name,
          stateCode: business.stateCode,
          gstin: business.gstin ?? '',
          address: business.address ?? '',
          phone: business.phone ?? '',
          email: business.email ?? '',
          invoicePrefix: business.invoicePrefix,
          nonGstPrefix: business.nonGstPrefix,
          defaultPaymentTermsDays: business.defaultPaymentTermsDays != null ? String(business.defaultPaymentTermsDays) : '',
        }}
        errors={errors}
      />
      <BankFields defaults={bank} errors={errors} />
      {state.status === 'success' && state.message && (
        <p className="text-sm text-positive">{state.message}</p>
      )}
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending ? 'Saving…' : 'Save changes'}
        </Button>
      </div>
    </form>
  )
}
