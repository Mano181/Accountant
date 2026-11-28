import { PageHeader, LinkButton } from '@/components/ui'
import { TablePageSkeleton } from '@/components/skeletons'

export default function Loading() {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Sales returns"
        action={<LinkButton href="/credit-notes/new">New credit note</LinkButton>}
      />
      <TablePageSkeleton columns={6} />
    </div>
  )
}
