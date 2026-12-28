import { requireBusiness } from '@/lib/tenant'
import { itemCategories } from '@/lib/item-categories'
import { isOwner } from '@/lib/roles'
import { createItemAction } from '../actions'
import { ItemForm } from '@/components/item-form'
import { PageHeader, Card } from '@/components/ui'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Add item — Accountant' }

export default async function NewItemPage() {
  const { business, role } = await requireBusiness()
  const categories = await itemCategories(business.id)

  return (
    <div className="grid max-w-2xl gap-6">
      <PageHeader title="Add item" />
      <Card className="p-6">
        <ItemForm action={createItemAction} submitLabel="Add item" showOpeningStock hideCost={!isOwner(role)} categories={categories} />
      </Card>
    </div>
  )
}
