import { PageHeader, LinkButton } from '@/components/ui'
import { TablePageSkeleton } from '@/components/skeletons'

export default function Loading() {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Payments Out"
        action={<LinkButton href="/payment-outs/new">Record payment</LinkButton>}
      />
      <TablePageSkeleton columns={6} />
    </div>
  )
}
