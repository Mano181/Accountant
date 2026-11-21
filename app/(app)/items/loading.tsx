import { PageHeader, LinkButton, Skeleton } from '@/components/ui'
import { TablePageSkeleton } from '@/components/skeletons'

export default function Loading() {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Items"
        action={<LinkButton href="/items/new">Add item</LinkButton>}
      />
      <Skeleton className="h-9 w-64" />
      <TablePageSkeleton columns={5} searchBar={false} />
    </div>
  )
}
