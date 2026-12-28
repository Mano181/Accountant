import { requireOwnerBusiness } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { itemCategories } from '@/lib/item-categories'
import { PageHeader, LinkButton, Card, EmptyState } from '@/components/ui'
import { AddCategoryForm, CategoryRow } from '@/components/category-forms'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Item categories — Accountant' }

export default async function CategoriesPage() {
  const { business } = await requireOwnerBusiness()
  const [names, counts] = await Promise.all([
    itemCategories(business.id),
    prisma.item.groupBy({ by: ['category'], where: { businessId: business.id }, _count: { _all: true } }),
  ])
  const countOf = new Map(counts.map((c) => [c.category, c._count._all]))

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Item categories"
        description={`${countOf.get(null) ?? 0} items have no category.`}
        action={<LinkButton href="/items" variant="secondary">Back to items</LinkButton>}
      />

      <Card className="p-4">
        <AddCategoryForm />
      </Card>

      <Card>
        {names.length === 0 ? (
          <EmptyState title="No categories yet" description="Add one above, then tick items on the Items page to put them in it." />
        ) : (
          <ul className="divide-y divide-line">
            {names.map((name) => (
              <CategoryRow key={name} name={name} count={countOf.get(name) ?? 0} names={names} />
            ))}
          </ul>
        )}
      </Card>
    </div>
  )
}
