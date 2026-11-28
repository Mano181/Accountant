import { PageHeader, LinkButton } from '@/components/ui'
import { TablePageSkeleton } from '@/components/skeletons'

export default function Loading() {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Purchase returns"
        action={<LinkButton href="/debit-notes/new">New debit note</LinkButton>}
      />
      <TablePageSkeleton columns={6} />
    </div>
  )
}
