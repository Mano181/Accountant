import { notFound } from 'next/navigation'
import { requireBusiness } from '@/lib/tenant'
import { isOwner } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { formatINR } from '@/lib/gst'
import { deleteDebitNoteAction } from '../actions'
import { DetailHeader } from '@/components/detail-header'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import {
  Card, CardHeader, Table, Th, Td, LinkButton, StatusBadge
} from '@/components/ui'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Debit Note — Accountant' }

export default async function DebitNoteDetailPage(
  props: { params: Promise<{ id: string }> },
) {
  const { id } = await props.params
  const { business, role } = await requireBusiness()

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
      <DetailHeader
        title={debitNote.number}
        badge={<StatusBadge status={debitNote.status} kind="note" />}
        summary={`${debitNote.party.name} · ${debitNote.date.toLocaleDateString('en-IN')} · ₹${formatINR(debitNote.total)}`}
        primary={<LinkButton href={`/debit-notes/${id}/edit`}>Edit</LinkButton>}
        more={[{ href: '/debit-notes', label: 'Back to debit notes' }]}
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 grid gap-4">
          <Card>
            <CardHeader
              title={debitNote.isGst ? 'GST debit note' : 'Debit note (non-GST)'}
              description={debitNote.reason ? `Reason: ${debitNote.reason}` : undefined}
              action={<StatusBadge status={debitNote.status} kind="note" />}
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
                    <Th className="hidden sm:table-cell">#</Th>
                    <Th>Description</Th>
                    <Th className="hidden sm:table-cell">HSN</Th>
                    <Th numeric>Qty</Th>
                    <Th numeric>Rate</Th>
                    {debitNote.isGst && <Th numeric className="hidden sm:table-cell">Taxable</Th>}
                    {debitNote.isGst && <Th numeric className="hidden sm:table-cell">GST%</Th>}
                    <Th numeric>Amount</Th>
                  </tr>
                </thead>
                <tbody>
                  {debitNote.lines.map((line, i) => {
                    const lineTotal = Number(line.taxableValue) + Number(line.cgstAmt) + Number(line.sgstAmt) + Number(line.igstAmt)
                    return (
                      <tr key={line.id} className="hover:bg-canvas">
                        <Td className="hidden sm:table-cell">{i + 1}</Td>
                        <Td>
                          {line.description}
                          <span className="block text-xs text-muted sm:hidden">{[line.hsnCode && `HSN ${line.hsnCode}`, debitNote.isGst && `GST ${Number(line.gstRatePct)}%`].filter(Boolean).join(' · ')}</span>
                        </Td>
                        <Td className="hidden sm:table-cell">{line.hsnCode ?? '—'}</Td>
                        <Td numeric>{Number(line.qty)} {line.unit}</Td>
                        <Td numeric>₹{formatINR(line.rate)}</Td>
                        {debitNote.isGst && <Td numeric className="hidden sm:table-cell">₹{formatINR(line.taxableValue)}</Td>}
                        {debitNote.isGst && <Td numeric className="hidden sm:table-cell">{Number(line.gstRatePct)}%</Td>}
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
          {isOwner(role) && (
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
          )}
        </div>
      </div>
    </div>
  )
}
