import { notFound } from 'next/navigation'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { formatINR } from '@/lib/gst'
import { deleteDebitNoteAction } from '../actions'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import {
  PageHeader, Card, CardHeader, Table, Th, Td, Badge, LinkButton,
} from '@/components/ui'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Debit Note — Accountant' }

const STATUS_TONE = { ISSUED: 'warning', PARTIAL: 'warning', APPLIED: 'positive' } as const
const STATUS_LABEL = { ISSUED: 'Issued', PARTIAL: 'Partial', APPLIED: 'Applied' } as const

export default async function DebitNoteDetailPage(
  props: { params: Promise<{ id: string }> },
) {
  const { id } = await props.params
  const { business } = await requireBusiness()

  const debitNote = await prisma.debitNote.findFirst({
    where: { id, businessId: business.id },
    include: {
      party: true,
      lines: { orderBy: { id: 'asc' } },
    },
  })
  if (!debitNote) notFound()

  return (
    <div className="grid gap-6">
      <PageHeader
        title={debitNote.number}
        description={`${debitNote.party.name} · ${debitNote.date.toLocaleDateString('en-IN')}`}
        action={
          <div className="flex gap-2">
            <LinkButton href={`/debit-notes/${id}/edit`} variant="secondary">Edit</LinkButton>
            <LinkButton href="/debit-notes" variant="secondary">Back</LinkButton>
          </div>
        }
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 grid gap-4">
          <Card>
            <CardHeader
              title={debitNote.isGst ? 'GST debit note' : 'Debit note (non-GST)'}
              description={debitNote.reason ? `Reason: ${debitNote.reason}` : undefined}
              action={<Badge tone={STATUS_TONE[debitNote.status]}>{STATUS_LABEL[debitNote.status]}</Badge>}
            />
            <div className="p-4 grid gap-4">
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <p className="text-xs text-muted">Supplier</p>
                  <p className="font-medium">{debitNote.party.name}</p>
                </div>
                <div>
                  <p className="text-xs text-muted">GSTIN</p>
                  <p className="font-mono text-xs">{debitNote.party.gstin ?? 'Unregistered'}</p>
                </div>
              </div>

              <Table>
                <thead>
                  <tr>
                    <Th>#</Th>
                    <Th>Description</Th>
                    <Th>HSN</Th>
                    <Th numeric>Qty</Th>
                    <Th numeric>Rate</Th>
                    {debitNote.isGst && <Th numeric>Taxable</Th>}
                    {debitNote.isGst && <Th numeric>GST%</Th>}
                    <Th numeric>Amount</Th>
                  </tr>
                </thead>
                <tbody>
                  {debitNote.lines.map((line, i) => {
                    const lineTotal = Number(line.taxableValue) + Number(line.cgstAmt) + Number(line.sgstAmt) + Number(line.igstAmt)
                    return (
                      <tr key={line.id} className="hover:bg-canvas">
                        <Td>{i + 1}</Td>
                        <Td>{line.description}</Td>
                        <Td>{line.hsnCode ?? '—'}</Td>
                        <Td numeric>{Number(line.qty)}</Td>
                        <Td numeric>₹{formatINR(line.rate)}</Td>
                        {debitNote.isGst && <Td numeric>₹{formatINR(line.taxableValue)}</Td>}
                        {debitNote.isGst && <Td numeric>{Number(line.gstRatePct)}%</Td>}
                        <Td numeric>₹{formatINR(lineTotal)}</Td>
                      </tr>
                    )
                  })}
                </tbody>
              </Table>

              <div className="flex justify-end">
                <div className="w-64 grid gap-1 text-sm">
                  <div className="flex justify-between">
                    <span className="text-muted">Subtotal</span>
                    <span>₹{formatINR(debitNote.subTotal)}</span>
                  </div>
                  {debitNote.isGst && (
                    debitNote.isInterState ? (
                      <div className="flex justify-between">
                        <span className="text-muted">IGST</span>
                        <span>₹{formatINR(debitNote.igstAmt)}</span>
                      </div>
                    ) : (
                      <>
                        <div className="flex justify-between">
                          <span className="text-muted">CGST</span>
                          <span>₹{formatINR(debitNote.cgstAmt)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-muted">SGST</span>
                          <span>₹{formatINR(debitNote.sgstAmt)}</span>
                        </div>
                      </>
                    )
                  )}
                  <div className="flex justify-between border-t border-line pt-1 font-semibold">
                    <span>Total</span>
                    <span>₹{formatINR(debitNote.total)}</span>
                  </div>
                </div>
              </div>
            </div>
          </Card>
        </div>

        <div className="grid gap-4 content-start">
          <Card className="p-4">
            <h3 className="mb-1 text-sm font-semibold">Delete this debit note</h3>
            <p className="mb-3 text-xs text-muted">Permanently removes the debit note.</p>
            <ConfirmDeleteButton
              action={deleteDebitNoteAction}
              hiddenFields={{ debitNoteId: id }}
              triggerLabel="Delete debit note"
              title="Delete this debit note?"
              description="Permanently removes the debit note. This cannot be undone."
              confirmLabel="Delete debit note"
              cancelLabel="Keep debit note"
            />
          </Card>
        </div>
      </div>
    </div>
  )
}
