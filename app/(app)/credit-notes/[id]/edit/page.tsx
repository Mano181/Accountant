import { packFields } from '@/lib/units'
import { notFound } from 'next/navigation'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { updateCreditNoteAction } from '../../actions'
import { DocumentLinesForm } from '@/components/document-lines-form'
import { PageHeader, LinkButton } from '@/components/ui'
import type { Metadata } from 'next'
import { todayISTString } from '@/lib/dates'

export const metadata: Metadata = { title: 'Edit credit note — Accountant' }

export default async function EditCreditNotePage(
  props: { params: Promise<{ id: string }> },
) {
  const { id } = await props.params
  const { business } = await requireBusiness()

  const creditNote = await prisma.creditNote.findFirst({
    where: { id, businessId: business.id },
    include: {
      party: true,
      lines: { orderBy: { id: 'asc' } },
    },
  })
  if (!creditNote) notFound()

  const customers = await prisma.party.findMany({
    where: { businessId: business.id, type: { in: ['CUSTOMER', 'BOTH'] } },
    orderBy: { name: 'asc' },
  })

  const items = await prisma.item.findMany({
    where: { businessId: business.id },
    orderBy: { name: 'asc' },
  })

  const today = todayISTString()
  const action = updateCreditNoteAction.bind(null, id)

  return (
    <div className="grid gap-6">
      <PageHeader
        title={`Edit credit note ${creditNote.number}`}
        action={<LinkButton href={`/credit-notes/${id}`} variant="secondary">Cancel</LinkButton>}
      />
      <DocumentLinesForm
        kind="credit-note"
        action={action}
        parties={customers.map((p) => ({ id: p.id, name: p.name, stateCode: p.stateCode }))}
        items={items.map((i) => ({
          id: i.id,
          name: i.name,
          hsnCode: i.hsnCode ?? '',
          unit: i.unit, ...packFields(i),
          salePrice: String(i.salePrice),
          gstRatePct: String(i.gstRatePct),
        }))}
        businessStateCode={business.stateCode}
        today={today}
        defaultValues={{
          partyId: creditNote.partyId,
          placeOfSupplyState: creditNote.party.stateCode ?? business.stateCode,
          date: creditNote.date.toISOString().slice(0, 10),
          isGst: creditNote.isGst,
          reason: creditNote.reason ?? undefined,
          lines: creditNote.lines.map((l) => ({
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
