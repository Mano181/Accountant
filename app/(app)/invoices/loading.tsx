import { PageHeader, Card, LinkButton, Skeleton } from '@/components/ui'
import { TablePageSkeleton } from '@/components/skeletons'

export default function Loading() {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Invoices"
        action={<LinkButton href="/invoices/new">New invoice</LinkButton>}
      />
      {/* GSTR-1 export card placeholder */}
      <Card className="p-4">
        <Skeleton className="h-4 w-40 mb-2" />
        <Skeleton className="h-3 w-64" />
      </Card>
      <TablePageSkeleton columns={7} />
    </div>
  )
}
