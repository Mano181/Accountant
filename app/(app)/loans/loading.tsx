import { PageHeader, LinkButton } from '@/components/ui'
import { TablePageSkeleton } from '@/components/skeletons'

export default function Loading() {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Loans"
        action={<LinkButton href="/loans/new">Add loan</LinkButton>}
      />
      <TablePageSkeleton columns={7} searchBar={false} />
    </div>
  )
}
