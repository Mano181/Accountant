import { notFound } from 'next/navigation'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { formatINR } from '@/lib/gst'
import { deleteEstimateAction, convertEstimateToInvoiceAction, convertEstimateToSaleOrderAction } from '../actions'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import {
  PageHeader, Card, CardHeader, Table, Th, Td, Badge, LinkButton, FormError,
} from '@/components/ui'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Estimate — Accountant' }

const STATUS_TONE = {
  DRAFT: 'neutral',
  SENT: 'brand',
  ACCEPTED: 'positive',
  EXPIRED: 'neutral',
} as const

const STATUS_LABEL = {
  DRAFT: 'Draft',
  SENT: 'Sent',
  ACCEPTED: 'Accepted',
  EXPIRED: 'Expired',
} as const

export default async function EstimateDetailPage(
  props: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> },
) {
  const { id } = await props.params
  const { error } = await props.searchParams
  const { business } = await requireBusiness()

  const estimate = await prisma.estimate.findFirst({
    where: { id, businessId: business.id },
    include: {
      party: true,
      lines: { orderBy: { id: 'asc' } },
    },
  })
  if (!estimate) notFound()

  return (
    <div className="grid gap-6">
      <PageHeader
        title={estimate.number}
        description={`${estimate.party.name} · ${estimate.date.toLocaleDateString('en-IN')}`}
        action={
          <div className="flex gap-2">
            <LinkButton href="/estimates" variant="secondary">Back</LinkButton>
            <LinkButton href={`/estimates/new?from=${id}`} variant="secondary">Duplicate</LinkButton>
            <LinkButton href={`/estimates/${id}/edit`} variant="secondary">Edit</LinkButton>
          </div>
        }
      />

      {error === 'already-converted' && (
        <FormError message="This estimate has already been converted to an invoice or a sale order." />
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 grid gap-4">
          <Card>
            <CardHeader
              title={estimate.isGst ? 'GST estimate' : 'Estimate (non-GST)'}
              description={estimate.validUntil ? `Valid until ${estimate.validUntil.toLocaleDateString('en-IN')}` : undefined}
              action={<Badge tone={STATUS_TONE[estimate.status]}>{STATUS_LABEL[estimate.status]}</Badge>}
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
                    <Th>#</Th>
                    <Th>Description</Th>
                    <Th>HSN</Th>
                    <Th numeric>Qty</Th>
                    <Th numeric>Rate</Th>
                    {estimate.isGst && <Th numeric>Taxable</Th>}
                    {estimate.isGst && <Th numeric>GST%</Th>}
                    <Th numeric>Amount</Th>
                  </tr>
                </thead>
                <tbody>
                  {estimate.lines.map((line, i) => {
                    const lineTotal = Number(line.taxableValue) + Number(line.cgstAmt) + Number(line.sgstAmt) + Number(line.igstAmt)
                    return (
                      <tr key={line.id} className="hover:bg-canvas">
                        <Td>{i + 1}</Td>
                        <Td>{line.description}</Td>
                        <Td>{line.hsnCode ?? '—'}</Td>
                        <Td numeric>{Number(line.qty)}</Td>
                        <Td numeric>₹{formatINR(line.rate)}</Td>
                        {estimate.isGst && <Td numeric>₹{formatINR(line.taxableValue)}</Td>}
                        {estimate.isGst && <Td numeric>{Number(line.gstRatePct)}%</Td>}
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
                Creates a new invoice with today&apos;s date using all lines from this estimate. The estimate will be marked as Accepted.
              </p>
              <form action={convertEstimateToInvoiceAction}>
                <input type="hidden" name="estimateId" value={id} />
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-2 rounded-md text-sm font-medium transition-colors bg-brand text-white hover:bg-brand/90 h-9 px-3"
                >
                  Convert to invoice
                </button>
              </form>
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

          <Card className="p-4">
            <h3 className="mb-1 text-sm font-semibold">Delete this estimate</h3>
            <p className="mb-3 text-xs text-muted">Permanently removes the estimate.</p>
            <ConfirmDeleteButton
              action={deleteEstimateAction}
              hiddenFields={{ estimateId: id }}
              triggerLabel="Delete estimate"
              title="Delete this estimate?"
              description="Permanently removes the estimate. This cannot be undone."
              confirmLabel="Delete estimate"
              cancelLabel="Keep estimate"
            />
          </Card>
        </div>
      </div>
    </div>
  )
}
