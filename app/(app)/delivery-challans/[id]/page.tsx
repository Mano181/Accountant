import { notFound } from 'next/navigation'
import Link from 'next/link'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { cancelChallanAction, deleteChallanAction } from '../actions'
import { DetailHeader } from '@/components/detail-header'
import { ShareDocumentButton } from '@/components/share-document-button'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { whatsappLink } from '@/lib/whatsapp'
import { Button, Card, CardHeader, Table, Th, Td, LinkButton, FormError, StatusBadge } from '@/components/ui'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Delivery challan — Accountant' }

const ERRORS: Record<string, string> = {
  'not-open': 'Only an open challan can be cancelled.',
  billed: 'This challan is billed. Cancel its invoice first and it reopens.',
  'period-locked': 'Books are locked for this date. Ask the owner to unlock before changing it.',
}

export default async function ChallanDetailPage(props: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }) {
  const { id } = await props.params
  const { error } = await props.searchParams
  const { business, role } = await requireBusiness()
  const challan = await prisma.deliveryChallan.findFirst({
    where: { id, businessId: business.id },
    include: { party: true, lines: { orderBy: { id: 'asc' } }, invoice: { select: { id: true, number: true } } },
  })
  if (!challan) notFound()
  // Other open challans of the same customer, so several can go on one invoice
  const others = challan.status === 'OPEN'
    ? await prisma.deliveryChallan.findMany({
        where: { businessId: business.id, partyId: challan.partyId, status: 'OPEN', id: { not: id } },
        orderBy: { date: 'asc' },
        select: { id: true, number: true, date: true },
      })
    : []

  const isOpen = challan.status === 'OPEN'
  const text = `Delivery challan ${challan.number} from ${business.name}${challan.vehicleNo ? `, vehicle ${challan.vehicleNo}` : ''}`

  return (
    <div className="grid gap-6">
      <DetailHeader
        title={challan.number}
        badge={<StatusBadge status={challan.status} kind="challan" />}
        summary={`${challan.party.name} · ${challan.date.toLocaleDateString('en-IN')} · ${challan.lines.length} item${challan.lines.length === 1 ? '' : 's'}`}
        primary={isOpen ? <LinkButton href={`/invoices/new?challan=${id}`}>Create invoice</LinkButton> : undefined}
        secondary={
          <>
            <ShareDocumentButton
              variant="secondary"
              pdfUrl={`/api/delivery-challans/${id}/pdf`}
              filename={`${challan.number.replace(/\//g, '-')}.pdf`}
              title={`Delivery challan ${challan.number}`}
              text={text}
              whatsappUrl={whatsappLink(challan.party.phone, text)}
            />
            <LinkButton href={`/api/delivery-challans/${id}/pdf`} target="_blank" prefetch={false} variant="secondary">Download PDF</LinkButton>
          </>
        }
        more={[
          { href: '/delivery-challans', label: 'Back to challans' },
          ...(isOpen ? [{ href: `/delivery-challans/${id}/edit`, label: 'Edit' }] : []),
        ]}
      />

      {error && ERRORS[error] && <FormError message={ERRORS[error]} />}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="grid gap-4 lg:col-span-2">
          <Card>
            <CardHeader title="Goods sent" description={challan.invoice ? undefined : 'No rates or tax: this is not a bill.'} />
            <div className="grid gap-4 p-4">
              <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
                <div><p className="text-xs text-muted">Customer</p><p className="font-medium">{challan.party.name}</p></div>
                <div><p className="text-xs text-muted">Vehicle no.</p><p>{challan.vehicleNo ?? '—'}</p></div>
                <div><p className="text-xs text-muted">Transport</p><p>{challan.transport ?? '—'}</p></div>
              </div>
              <Table>
                <thead><tr><Th>#</Th><Th>Item</Th><Th>HSN</Th><Th numeric>Qty</Th><Th>Unit</Th></tr></thead>
                <tbody>
                  {challan.lines.map((l, i) => (
                    <tr key={l.id} className="hover:bg-canvas">
                      <Td>{i + 1}</Td><Td>{l.description}</Td><Td>{l.hsnCode ?? '—'}</Td><Td numeric>{Number(l.qty)}</Td><Td>{l.unit}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              {challan.notes && (
                <div className="border-t border-line pt-3">
                  <p className="text-xs text-muted">Notes</p>
                  <p className="whitespace-pre-line text-sm">{challan.notes}</p>
                </div>
              )}
            </div>
          </Card>
        </div>

        <div className="grid content-start gap-4">
          {isOpen && (
            <Card className="p-4">
              <h3 className="mb-1 text-sm font-semibold">Create invoice</h3>
              <p className="mb-3 text-xs text-muted">Opens a new invoice with these items at today&apos;s prices so you can check it first. Stock leaves when you save, and this challan is marked Billed.</p>
              {others.length === 0 ? (
                <LinkButton href={`/invoices/new?challan=${id}`}>Create invoice</LinkButton>
              ) : (
                <form action="/invoices/new" method="get" className="grid gap-2">
                  <input type="hidden" name="challan" value={id} />
                  <p className="text-xs font-medium">Bill together with this customer&apos;s other open challans:</p>
                  {others.map((o) => (
                    <label key={o.id} className="flex items-center gap-2 text-sm">
                      <input type="checkbox" name="challan" value={o.id} className="accent-brand" />
                      {o.number} <span className="text-xs text-muted">{o.date.toLocaleDateString('en-IN')}</span>
                    </label>
                  ))}
                  <Button type="submit">Create invoice</Button>
                </form>
              )}
            </Card>
          )}
          {challan.invoice && (
            <Card className="p-4">
              <h3 className="mb-1 text-sm font-semibold">Billed on</h3>
              <Link href={`/invoices/${challan.invoice.id}`} className="text-sm font-medium text-brand hover:underline">{challan.invoice.number}</Link>
              <p className="mt-1 text-xs text-muted">Cancelling that invoice reopens this challan.</p>
            </Card>
          )}
          {role === 'OWNER' && isOpen && (
            <Card className="p-4">
              <h3 className="mb-1 text-sm font-semibold">Cancel this challan</h3>
              <p className="mb-3 text-xs text-muted">For goods that came back or a challan made in error. It can no longer be billed.</p>
              <ConfirmDeleteButton action={cancelChallanAction} hiddenFields={{ challanId: id }} triggerLabel="Cancel challan" title="Cancel this challan?" description="The challan stays on record as cancelled and can't be billed." confirmLabel="Cancel challan" cancelLabel="Keep challan" />
            </Card>
          )}
          {role === 'OWNER' && !challan.invoice && (
            <Card className="p-4">
              <h3 className="mb-1 text-sm font-semibold">Delete this challan</h3>
              <p className="mb-3 text-xs text-muted">Permanently removes it. The number is not reused.</p>
              <ConfirmDeleteButton action={deleteChallanAction} hiddenFields={{ challanId: id }} triggerLabel="Delete challan" title="Delete this challan?" description="Permanently removes the challan. This cannot be undone." confirmLabel="Delete challan" cancelLabel="Keep challan" />
            </Card>
          )}
        </div>
      </div>
    </div>
  )
}
