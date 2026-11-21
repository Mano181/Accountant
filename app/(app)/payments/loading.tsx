import { PageHeader, LinkButton } from '@/components/ui'
import { TablePageSkeleton } from '@/components/skeletons'

export default function Loading() {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Payments In"
        action={<LinkButton href="/payments/new">Record payment</LinkButton>}
      />
      <TablePageSkeleton columns={6} />
    </div>
  )
}
