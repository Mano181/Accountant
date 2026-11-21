import { PageHeader, LinkButton } from '@/components/ui'
import { DashboardSkeleton } from '@/components/skeletons'

export default function Loading() {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Dashboard"
        description="Your billing at a glance."
        action={<LinkButton href="/invoices/new">New invoice</LinkButton>}
      />
      <DashboardSkeleton />
    </div>
  )
}
