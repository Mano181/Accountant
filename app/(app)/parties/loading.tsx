import { PageHeader, LinkButton, Skeleton } from '@/components/ui'
import { TablePageSkeleton } from '@/components/skeletons'

export default function Loading() {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Parties"
        action={<LinkButton href="/parties/new">Add party</LinkButton>}
      />
      <Skeleton className="h-9 w-64" />
      <TablePageSkeleton columns={6} searchBar={false} />
    </div>
  )
}
