import { requireOwnerBusiness } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { PageHeader } from '@/components/ui'
import { InvoicePrintForm } from './invoice-print-form'
import { PrintImages } from './print-images'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Invoice print — Accountant' }

export default async function InvoicePrintSettingsPage() {
  const { business } = await requireOwnerBusiness()

  const [biz, assets, latest] = await Promise.all([
    prisma.business.findUnique({
      where: { id: business.id },
      select: {
        invoiceTheme: true, invoicePaper: true, invoiceAccent: true,
        printShowHsn: true, printShowDiscount: true, printShowUnit: true, printShowSignature: true, printShowBank: true,
        termsAndConditions: true,
      },
    }),
    prisma.businessAsset.findMany({ where: { businessId: business.id }, select: { kind: true, updatedAt: true } }),
    prisma.invoice.findFirst({ where: { businessId: business.id }, orderBy: { createdAt: 'desc' }, select: { id: true } }),
  ])
  const stamp = (kind: string) => assets.find((a) => a.kind === kind)?.updatedAt.getTime() ?? null

  return (
    <div className="grid gap-6">
      <PageHeader title="Invoice print" description="How your invoices and estimates look on paper and in the PDF you share." />
      <PrintImages logoStamp={stamp('LOGO')} signatureStamp={stamp('SIGNATURE')} />
      <InvoicePrintForm
        previewId={latest?.id ?? 'sample'}
        defaults={{
          theme: biz?.invoiceTheme ?? 'CLASSIC',
          paper: biz?.invoicePaper ?? 'A4',
          accent: biz?.invoiceAccent ?? '#c8102e',
          showHsn: biz?.printShowHsn ?? true,
          showDiscount: biz?.printShowDiscount ?? true,
          showUnit: biz?.printShowUnit ?? true,
          showSignature: biz?.printShowSignature ?? true,
          showBank: biz?.printShowBank ?? true,
          terms: biz?.termsAndConditions ?? '',
        }}
      />
    </div>
  )
}
