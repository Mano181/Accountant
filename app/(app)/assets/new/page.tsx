import { requireOwnerBusiness } from '@/lib/roles'
import { accountOptions } from '@/lib/accounts'
import { todayISTString } from '@/lib/dates'
import { AssetForm } from '@/components/asset-form'
import { PageHeader, Card, LinkButton } from '@/components/ui'
import { createAssetAction } from '../actions'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Add fixed asset — Accountant' }

export default async function NewAssetPage() {
  const { business } = await requireOwnerBusiness()
  return (
    <div className="grid max-w-2xl gap-6">
      <PageHeader
        title="Add a fixed asset"
        description="Something you bought to keep using: a vehicle, machine, computer or furniture. It is not an expense; it loses value a little each year instead."
        action={<LinkButton href="/assets" variant="secondary">Back</LinkButton>}
      />
      <Card className="p-5">
        <AssetForm today={todayISTString()} accounts={await accountOptions(business.id)} action={createAssetAction} />
      </Card>
    </div>
  )
}
