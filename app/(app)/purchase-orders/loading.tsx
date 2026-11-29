import { PageHeader, LinkButton } from '@/components/ui'
import { TablePageSkeleton } from '@/components/skeletons'

export default function Loading() {
  return (
    <div className="grid gap-6">
      <PageHeader title="Purchase orders" action={<LinkButton href="/purchase-orders/new">New order</LinkButton>} />
      <TablePageSkeleton columns={6} />
    </div>
  )
}
