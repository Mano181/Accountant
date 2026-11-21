import { PageHeader, LinkButton } from '@/components/ui'
import { TablePageSkeleton } from '@/components/skeletons'

export default function Loading() {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Expenses"
        action={<LinkButton href="/expenses/new">Add expense</LinkButton>}
      />
      <TablePageSkeleton columns={6} />
    </div>
  )
}
