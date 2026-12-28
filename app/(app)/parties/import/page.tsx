import Link from 'next/link'
import { requireBusiness } from '@/lib/tenant'
import { importPartiesAction } from '../actions'
import { ItemImportForm } from '@/components/item-import-form'
import { PageHeader, Card, LinkButton } from '@/components/ui'
import { PARTY_IMPORT_HEADERS } from '@/lib/party-import'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Import parties — Accountant' }

export default async function ImportPartiesPage() {
  await requireBusiness()
  return (
    <div className="grid max-w-2xl gap-6">
      <PageHeader
        title="Import parties"
        description="Add many customers and suppliers at once from an Excel or CSV file."
        action={<LinkButton href="/parties/import/template" variant="secondary">Download template</LinkButton>}
      />
      <p className="mb-4 text-sm text-muted">Moving from Vyapar? <Link href="/settings/vyapar-import" className="underline">Import its reports with opening balances</Link>.</p>
      <Card className="grid gap-6 p-6">
        <div className="grid gap-2 text-sm text-muted">
          <p>The first row must be a header row. Columns: {Object.values(PARTY_IMPORT_HEADERS).join(', ')}.</p>
          <p>
            Party Name is required. Type is Customer, Supplier or Both (Customer if blank). State can be a name or a GST state
            code; if you give a GSTIN the state is taken from it. Price Level is Retail or Wholesale.
          </p>
          <p>Parties whose name already exists are skipped, and rows with errors are skipped and listed after the import. Up to 2,000 rows and 1 MB per file.</p>
        </div>
        <ItemImportForm
          action={importPartiesAction}
          noun={{ one: 'party', many: 'parties', listHref: '/parties', listLabel: 'View parties' }}
        />
      </Card>
    </div>
  )
}
