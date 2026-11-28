import { requireOwnerBusiness } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { BusinessSettingsForm } from './business-settings-form'
import { Card, CardHeader, PageHeader, LinkButton } from '@/components/ui'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Business settings — Accountant' }

export default async function BusinessSettingsPage() {
  const { business } = await requireOwnerBusiness()

  const biz = await prisma.business.findUnique({
    where: { id: business.id },
    select: {
      nextInvoiceNo: true,
      nextNonGstNo: true,
      invoicePrefix: true,
      nonGstPrefix: true,
    },
  })

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Business settings"
        description="These details appear on every invoice you issue."
        action={process.env.SINGLE_BUSINESS !== 'true' ? <LinkButton href="/onboarding" variant="secondary">Add another business</LinkButton> : undefined}
      />

      <Card className="p-6">
        <BusinessSettingsForm business={business} />
      </Card>

      <Card>
        <CardHeader
          title="Invoice numbering"
          description="Numbers are allocated automatically and never reused."
        />
        <div className="px-4 py-3 text-sm">
          Your next invoice will be{' '}
          <strong>
            {biz?.invoicePrefix ?? 'INV-'}
            {biz?.nextInvoiceNo ?? 1}
          </strong>
          , and your next non-GST bill will be{' '}
          <strong>
            {biz?.nonGstPrefix ?? 'BOS-'}
            {biz?.nextNonGstNo ?? 1}
          </strong>
          .
        </div>
      </Card>
    </div>
  )
}
