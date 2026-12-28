import { requireBusiness } from '@/lib/tenant'
import { createPartyAction } from '../actions'
import { PartyForm } from '@/components/party-form'
import { PageHeader, Card } from '@/components/ui'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Add party — Accountant' }

export default async function NewPartyPage() {
  await requireBusiness()

  return (
    <div className="grid max-w-2xl gap-6">
      <PageHeader
        title="Add party"
        description="A customer or supplier you trade with."
      />
      <Card className="p-6">
        <PartyForm action={createPartyAction} submitLabel="Add party" />
      </Card>
    </div>
  )
}
