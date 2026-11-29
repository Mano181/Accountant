import { PageHeader, LinkButton } from '@/components/ui'
import { TablePageSkeleton } from '@/components/skeletons'

export default function Loading() {
  return (
    <div className="grid gap-6">
      <PageHeader title="Sale orders" action={<LinkButton href="/sale-orders/new">New order</LinkButton>} />
      <TablePageSkeleton columns={6} />
    </div>
  )
}
