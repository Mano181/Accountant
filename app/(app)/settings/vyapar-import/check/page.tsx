import Link from 'next/link'
import { requireOwnerBusiness } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { runState } from '@/lib/vyapar-history-run'
import { Card, PageHeader } from '@/components/ui'
import { CheckForm } from './check-form'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Check the Vyapar import — Accountant' }

export default async function VyaparCheckPage() {
  const { business } = await requireOwnerBusiness()
  const st = await runState(prisma, business.id)

  return (
    <div className="grid max-w-5xl gap-6">
      <PageHeader title="Check the Vyapar import" description={`Does ${business.name} hold what Vyapar had? Upload the same backup again to compare.`} />
      {st.started ? <CheckForm /> : (
        <Card>
          <p className="p-4 text-sm">
            This business was not created by a full-history Vyapar import, so there is nothing to compare. <Link href="/settings/vyapar-import" className="underline">Back to Import from Vyapar</Link>.
          </p>
        </Card>
      )}
      <p className="text-sm text-muted"><Link href="/settings/vyapar-import" className="underline">Back to Import from Vyapar</Link></p>
    </div>
  )
}
