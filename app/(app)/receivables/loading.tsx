import { PageHeader } from '@/components/ui'
import { TablePageSkeleton } from '@/components/skeletons'

export default function Loading() {
  return (
    <div className="grid gap-6">
      <PageHeader title="Customer dues" />
      <TablePageSkeleton columns={3} searchBar={false} />
    </div>
  )
}
