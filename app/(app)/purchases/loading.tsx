import { PageHeader, LinkButton } from '@/components/ui'
import { TablePageSkeleton } from '@/components/skeletons'

export default function Loading() {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Purchases"
        action={<LinkButton href="/purchases/new">New purchase</LinkButton>}
      />
      <TablePageSkeleton columns={6} />
    </div>
  )
}
