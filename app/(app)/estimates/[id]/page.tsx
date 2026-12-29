import { notFound } from 'next/navigation'
import { requireBusiness } from '@/lib/tenant'
import { isOwner } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { formatINR } from '@/lib/gst'
import { deleteEstimateAction, convertEstimateToSaleOrderAction } from '../actions'
import { DetailHeader } from '@/components/detail-header'
import { ShareDocumentButton } from '@/components/share-document-button'
import { whatsappLink } from '@/lib/whatsapp'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import {
  Card, CardHeader, Table, Th, Td, LinkButton, FormError, StatusBadge
} from '@/components/ui'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Estimate — Accountant' }

export default async function EstimateDetailPage(
  props: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> },
) {
  const { id } = await props.params
  const { error } = await props.searchParams
  const { business, role } = await requireBusiness()

  const estimate = await prisma.estimate.findFirst({
    where: { id, businessId: business.id },
    include: {
      party: true,
      lines: { orderBy: { id: 'asc' } },
    },
  })
  if (!estimate) notFound()

  const isProforma = estimate.kind === 'PROFORMA'
  const noun = isProforma ? 'Proforma invoice' : 'Estimate'
  const whatsappText = `${noun} ${estimate.number} for ₹${formatINR(estimate.total)} from ${business.name}`

  return (
    <div className="grid gap-6">
      <DetailHeader
        title={estimate.number}
        badge={<StatusBadge status={estimate.status} kind="estimate" />}
        summary={`${estimate.party.name} · ${estimate.date.toLocaleDateString('en-IN')} · ₹${formatINR(estimate.total)}`}
        primary={
          estimate.status !== 'ACCEPTED'
            ? <LinkButton href={`/invoices/new?estimate=${id}`}>Convert to invoice</LinkButton>
            : undefined
        }
        secondary={
          <>
            <ShareDocumentButton
              variant="secondary"
              pdfUrl={`/api/estimates/${id}/pdf`}
              filename={`${estimate.number.replace(/\//g, '-')}.pdf`}
              title={`${noun} ${estimate.number}`}
              text={whatsappText}
              whatsappUrl={whatsappLink(estimate.party.phone, whatsappText)}
            />
            <LinkButton href={`/api/estimates/${id}/pdf`} target="_blank" prefetch={false} variant="secondary">
              Download PDF
            </LinkButton>
          </>
        }
        more={[
          { href: isProforma ? '/estimates?kind=PROFORMA' : '/estimates', label: isProforma ? 'Back to proformas' : 'Back to estimates' },
          { href: `/estimates/${id}/edit`, label: 'Edit' },
          { href: `/estimates/new?from=${id}${isProforma ? '&kind=proforma' : ''}`, label: 'Duplicate' },
        ]}
      />

      {error === 'already-converted' && (
        <FormError message="This document has already been converted to an invoice or a sale order." />
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 grid gap-4">
          <Card>
            <CardHeader
              title={`${estimate.isGst ? 'GST' : 'Non-GST'} ${noun.toLowerCase()}`}
              description={estimate.validUntil ? `Valid until ${estimate.validUntil.toLocaleDateString('en-IN')}` : undefined}
              action={<StatusBadge status={estimate.status} kind="estimate" />}
            />
            <div className="p-4 grid gap-4">
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <p className="text-xs text-muted">Customer</p>
                  <p className="font-medium">{estimate.party.name}</p>
                </div>
                <div>
                  <p className="text-xs text-muted">GSTIN</p>
                  <p className="font-mono text-xs">{estimate.party.gstin ?? 'Unregistered'}</p>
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
                    {estimate.isGst && <Th numeric className="hidden sm:table-cell">Taxable</Th>}
                    {estimate.isGst && <Th numeric className="hidden sm:table-cell">GST%</Th>}
                    <Th numeric>Amount</Th>
                  </tr>
                </thead>
                <tbody>
                  {estimate.lines.map((line, i) => {
                    const lineTotal = Number(line.taxableValue) + Number(line.cgstAmt) + Number(line.sgstAmt) + Number(line.igstAmt)
                    return (
                      <tr key={line.id} className="hover:bg-canvas">
                        <Td className="hidden sm:table-cell">{i + 1}</Td>
                        <Td>
                          {line.description}
                          <span className="block text-xs text-muted sm:hidden">{[line.hsnCode && `HSN ${line.hsnCode}`, estimate.isGst && `GST ${Number(line.gstRatePct)}%`].filter(Boolean).join(' · ')}</span>
                        </Td>
                        <Td className="hidden sm:table-cell">{line.hsnCode ?? '—'}</Td>
                        <Td numeric>{Number(line.qty)} {line.unit}</Td>
                        <Td numeric>₹{formatINR(line.rate)}</Td>
                        {estimate.isGst && <Td numeric className="hidden sm:table-cell">₹{formatINR(line.taxableValue)}</Td>}
                        {estimate.isGst && <Td numeric className="hidden sm:table-cell">{Number(line.gstRatePct)}%</Td>}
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
                    <span>₹{formatINR(estimate.subTotal)}</span>
                  </div>
                  {estimate.isGst && (
                    estimate.isInterState ? (
                      <div className="flex justify-between">
                        <span className="text-muted">IGST</span>
                        <span>₹{formatINR(estimate.igstAmt)}</span>
                      </div>
                    ) : (
                      <>
                        <div className="flex justify-between">
                          <span className="text-muted">CGST</span>
                          <span>₹{formatINR(estimate.cgstAmt)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-muted">SGST</span>
                          <span>₹{formatINR(estimate.sgstAmt)}</span>
                        </div>
                      </>
                    )
                  )}
                  <div className="flex justify-between border-t border-line pt-1 font-semibold">
                    <span>Total</span>
                    <span>₹{formatINR(estimate.total)}</span>
                  </div>
                </div>
              </div>

              {estimate.notes && (
                <div className="border-t border-line pt-3">
                  <p className="text-xs text-muted">Notes</p>
                  <p className="text-sm whitespace-pre-line">{estimate.notes}</p>
                </div>
              )}
            </div>
          </Card>
        </div>

        <div className="grid gap-4 content-start">
          {estimate.status !== 'ACCEPTED' && (
            <Card className="p-4">
              <h3 className="mb-1 text-sm font-semibold">Convert to invoice</h3>
              <p className="mb-3 text-xs text-muted">
                Opens a new invoice with this document&apos;s lines and today&apos;s date so you can check it before saving. It is marked as Accepted when you save.
              </p>
              <LinkButton href={`/invoices/new?estimate=${id}`}>Convert to invoice</LinkButton>
            </Card>
          )}

          {estimate.status !== 'ACCEPTED' && (
            <Card className="p-4">
              <h3 className="mb-1 text-sm font-semibold">Convert to sale order</h3>
              <p className="mb-3 text-xs text-muted">
                For when the customer accepts but wants it delivered later. Creates a sale order you can bill in parts; nothing moves from stock until you invoice. The estimate will be marked as Accepted.
              </p>
              <form action={convertEstimateToSaleOrderAction}>
                <input type="hidden" name="estimateId" value={id} />
                <button
                  type="submit"
                  className="inline-flex h-9 items-center justify-center gap-2 rounded-md border border-line bg-surface px-3 text-sm font-medium text-ink transition-colors hover:bg-canvas"
                >
                  Convert to sale order
                </button>
              </form>
            </Card>
          )}

          {isOwner(role) && (
            <Card className="p-4">
              <h3 className="mb-1 text-sm font-semibold">Delete this {noun.toLowerCase()}</h3>
              <p className="mb-3 text-xs text-muted">Permanently removes the estimate.</p>
              <ConfirmDeleteButton
                action={deleteEstimateAction}
                hiddenFields={{ estimateId: id }}
                triggerLabel={`Delete ${noun.toLowerCase()}`}
                title={`Delete this ${noun.toLowerCase()}?`}
                description="Permanently removes the estimate. This cannot be undone."
                confirmLabel={`Delete ${noun.toLowerCase()}`}
                cancelLabel={`Keep ${noun.toLowerCase()}`}
              />
            </Card>
          )}
        </div>
      </div>
    </div>
  )
}
