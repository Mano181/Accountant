import { requireBusiness } from '@/lib/tenant'
import { createItemAction } from '../actions'
import { ItemForm } from '@/components/item-form'
import { PageHeader, Card } from '@/components/ui'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Add item — Accountant' }

export default async function NewItemPage() {
  await requireBusiness()

  return (
    <div className="max-w-2xl">
      <PageHeader title="Add item" />
      <Card className="p-6">
        <ItemForm action={createItemAction} submitLabel="Add item" showOpeningStock />
      </Card>
    </div>
  )
}
