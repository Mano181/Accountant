import { requireOwnerBusiness } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { fyCode, formatDocumentNumber } from '@/lib/numbering'
import { todayIST } from '@/lib/dates'
import { BusinessSettingsForm } from './business-settings-form'
import { Card, CardHeader, PageHeader, LinkButton } from '@/components/ui'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Business settings — Accountant' }

export default async function BusinessSettingsPage() {
  const { business } = await requireOwnerBusiness()

  const biz = await prisma.business.findUnique({
    where: { id: business.id },
    select: {
      invoicePrefix: true,
      nonGstPrefix: true,
      bankName: true,
      bankAccountNo: true,
      bankIfsc: true,
      upiId: true,
      termsAndConditions: true,
    },
  })

  // Preview the next numbers in this financial year's series
  const fy = fyCode(todayIST())
  const counters = await prisma.documentCounter.findMany({
    where: { businessId: business.id, fy, series: { in: ['INVOICE', 'NONGST'] } },
  })
  const last = (series: string) => counters.find((c) => c.series === series)?.next ?? 0
  const nextInvoice = formatDocumentNumber(biz?.invoicePrefix ?? 'INV-', fy, last('INVOICE') + 1)
  const nextBill = formatDocumentNumber(biz?.nonGstPrefix ?? 'BOS-', fy, last('NONGST') + 1)

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Business settings"
        description="These details appear on every invoice you issue."
        action={process.env.SINGLE_BUSINESS !== 'true' ? <LinkButton href="/onboarding" variant="secondary">Add another business</LinkButton> : undefined}
      />

      <Card className="p-6">
        <BusinessSettingsForm
          business={business}
          bank={{
            bankName: biz?.bankName ?? '',
            bankAccountNo: biz?.bankAccountNo ?? '',
            bankIfsc: biz?.bankIfsc ?? '',
            upiId: biz?.upiId ?? '',
            termsAndConditions: biz?.termsAndConditions ?? '',
          }}
        />
      </Card>

      <Card>
        <CardHeader
          title="Your data"
          description="A copy of everything: items, parties, invoices, bills, payments, expenses, loans and stock movements."
        />
        <div className="px-4 py-3">
          <LinkButton href="/api/export" prefetch={false} variant="secondary">Download all my data (Excel)</LinkButton>
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Invoice numbering"
          description="Numbers restart each financial year (April to March), are allocated automatically and never reused."
        />
        <div className="px-4 py-3 text-sm">
          Your next invoice will be <strong>{nextInvoice}</strong>, and your next non-GST bill will be{' '}
          <strong>{nextBill}</strong>.
        </div>
      </Card>
    </div>
  )
}
