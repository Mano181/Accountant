import { PageHeader } from '@/components/ui'
import { TablePageSkeleton } from '@/components/skeletons'

export default function Loading() {
  return (
    <div className="grid gap-6">
      <PageHeader title="Accounts" />
      <TablePageSkeleton columns={4} searchBar={false} />
    </div>
  )
}
