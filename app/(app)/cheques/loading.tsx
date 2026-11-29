import { PageHeader } from '@/components/ui'
import { TablePageSkeleton } from '@/components/skeletons'

export default function Loading() {
  return (
    <div className="grid gap-6">
      <PageHeader title="Cheques" />
      <TablePageSkeleton columns={6} searchBar={false} />
    </div>
  )
}
