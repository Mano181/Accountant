import { packFields } from '@/lib/units'
import { notFound } from 'next/navigation'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { updateDebitNoteAction } from '../../actions'
import { DocumentLinesForm } from '@/components/document-lines-form'
import { PageHeader } from '@/components/ui'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Edit debit note — Accountant' }

export default async function EditDebitNotePage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params
  const { business } = await requireBusiness()

  const [debitNote, suppliers, items] = await Promise.all([
    prisma.debitNote.findFirst({
      where: { id, businessId: business.id },
      include: { party: true, lines: { orderBy: { id: 'asc' } } },
    }),
    prisma.party.findMany({
      where: { businessId: business.id, type: { in: ['SUPPLIER', 'BOTH'] } },
      orderBy: { name: 'asc' },
    }),
    prisma.item.findMany({
      where: { businessId: business.id },
      orderBy: { name: 'asc' },
    }),
  ])

  if (!debitNote) notFound()

  const action = updateDebitNoteAction.bind(null, id)

  return (
    <div className="grid gap-6">
      <PageHeader title={`Edit debit note ${debitNote.number}`} />
      <DocumentLinesForm
        kind="debit-note"
        action={action}
        parties={suppliers.map((p) => ({ id: p.id, name: p.name, stateCode: p.stateCode }))}
        items={items.map((i) => ({
          id: i.id,
          name: i.name,
          hsnCode: i.hsnCode ?? '',
          unit: i.unit, ...packFields(i),
          salePrice: String(i.salePrice),
          gstRatePct: String(i.gstRatePct),
        }))}
        businessStateCode={business.stateCode}
        today={debitNote.date.toISOString().slice(0, 10)}
        defaultValues={{
          partyId: debitNote.partyId,
          placeOfSupplyState: debitNote.party.stateCode ?? business.stateCode,
          date: debitNote.date.toISOString().slice(0, 10),
          isGst: debitNote.isGst,
          reason: debitNote.reason ?? '',
          lines: debitNote.lines.map((l) => ({
            itemId: l.itemId ?? '',
            description: l.description,
            hsnCode: l.hsnCode ?? '',
            qty: String(l.qty),
            unit: l.unit,
            rate: String(l.rate),
            discountPct: '0',
            gstRatePct: String(l.gstRatePct),
          })),
        }}
      />
    </div>
  )
}
