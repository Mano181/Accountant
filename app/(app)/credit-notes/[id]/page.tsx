import { notFound } from 'next/navigation'
import { requireBusiness } from '@/lib/tenant'
import { isOwner } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { formatINR } from '@/lib/gst'
import { deleteCreditNoteAction } from '../actions'
import { DetailHeader } from '@/components/detail-header'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import {
  Card, CardHeader, Table, Th, Td, LinkButton, StatusBadge
} from '@/components/ui'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Credit Note — Accountant' }

export default async function CreditNoteDetailPage(
  props: { params: Promise<{ id: string }> },
) {
  const { id } = await props.params
  const { business, role } = await requireBusiness()

  const creditNote = await prisma.creditNote.findFirst({
    where: { id, businessId: business.id },
    include: {
      party: true,
      lines: { orderBy: { id: 'asc' } },
    },
  })
  if (!creditNote) notFound()

  return (
    <div className="grid gap-6">
      <DetailHeader
        title={creditNote.number}
        badge={<StatusBadge status={creditNote.status} kind="note" />}
        summary={`${creditNote.party.name} · ${creditNote.date.toLocaleDateString('en-IN')} · ₹${formatINR(creditNote.total)}`}
        primary={<LinkButton href={`/credit-notes/${id}/edit`}>Edit</LinkButton>}
        more={[{ href: '/credit-notes', label: 'Back to credit notes' }]}
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 grid gap-4">
          <Card>
            <CardHeader
              title={creditNote.isGst ? 'GST credit note' : 'Credit note (non-GST)'}
              description={creditNote.reason ? `Reason: ${creditNote.reason}` : undefined}
              action={<StatusBadge status={creditNote.status} kind="note" />}
            />
            <div className="p-4 grid gap-4">
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <p className="text-xs text-muted">Customer</p>
                  <p className="font-medium">{creditNote.party.name}</p>
                </div>
                <div>
                  <p className="text-xs text-muted">GSTIN</p>
                  <p className="font-mono text-xs">{creditNote.party.gstin ?? 'Unregistered'}</p>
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
                    {creditNote.isGst && <Th numeric className="hidden sm:table-cell">Taxable</Th>}
                    {creditNote.isGst && <Th numeric className="hidden sm:table-cell">GST%</Th>}
                    <Th numeric>Amount</Th>
                  </tr>
                </thead>
                <tbody>
                  {creditNote.lines.map((line, i) => {
                    const lineTotal = Number(line.taxableValue) + Number(line.cgstAmt) + Number(line.sgstAmt) + Number(line.igstAmt)
                    return (
                      <tr key={line.id} className="hover:bg-canvas">
                        <Td className="hidden sm:table-cell">{i + 1}</Td>
                        <Td>
                          {line.description}
                          <span className="block text-xs text-muted sm:hidden">{[line.hsnCode && `HSN ${line.hsnCode}`, creditNote.isGst && `GST ${Number(line.gstRatePct)}%`].filter(Boolean).join(' · ')}</span>
                        </Td>
                        <Td className="hidden sm:table-cell">{line.hsnCode ?? '—'}</Td>
                        <Td numeric>{Number(line.qty)} {line.unit}</Td>
                        <Td numeric>₹{formatINR(line.rate)}</Td>
                        {creditNote.isGst && <Td numeric className="hidden sm:table-cell">₹{formatINR(line.taxableValue)}</Td>}
                        {creditNote.isGst && <Td numeric className="hidden sm:table-cell">{Number(line.gstRatePct)}%</Td>}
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
                    <span>₹{formatINR(creditNote.subTotal)}</span>
                  </div>
                  {creditNote.isGst && (
                    creditNote.isInterState ? (
                      <div className="flex justify-between">
                        <span className="text-muted">IGST</span>
                        <span>₹{formatINR(creditNote.igstAmt)}</span>
                      </div>
                    ) : (
                      <>
                        <div className="flex justify-between">
                          <span className="text-muted">CGST</span>
                          <span>₹{formatINR(creditNote.cgstAmt)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-muted">SGST</span>
                          <span>₹{formatINR(creditNote.sgstAmt)}</span>
                        </div>
                      </>
                    )
                  )}
                  <div className="flex justify-between border-t border-line pt-1 font-semibold">
                    <span>Total</span>
                    <span>₹{formatINR(creditNote.total)}</span>
                  </div>
                </div>
              </div>
            </div>
          </Card>
        </div>

        <div className="grid gap-4 content-start">
          {isOwner(role) && (
            <Card className="p-4">
              <h3 className="mb-1 text-sm font-semibold">Delete this credit note</h3>
              <p className="mb-3 text-xs text-muted">Permanently removes the credit note.</p>
              <ConfirmDeleteButton
                action={deleteCreditNoteAction}
                hiddenFields={{ creditNoteId: id }}
                triggerLabel="Delete credit note"
                title="Delete this credit note?"
                description="Permanently removes the credit note. This cannot be undone."
                confirmLabel="Delete credit note"
                cancelLabel="Keep credit note"
              />
            </Card>
          )}
        </div>
      </div>
    </div>
  )
}
