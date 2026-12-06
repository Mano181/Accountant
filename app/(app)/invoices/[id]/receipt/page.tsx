import { notFound } from 'next/navigation'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { PosReceipt } from '@/components/pos-receipt'
import { LinkButton } from '@/components/ui'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Thermal receipt — Accountant' }

/** An invoice as a 58/80 mm receipt: Bluetooth ESC/POS where the browser has it, else a narrow browser print. */
export default async function InvoiceReceiptPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params
  const { business } = await requireBusiness()

  const invoice = await prisma.invoice.findFirst({
    where: { id, businessId: business.id },
    include: { party: true, lines: { orderBy: { id: 'asc' } } },
  })
  if (!invoice) notFound()

  const paid = Number(invoice.amountPaid)
  return (
    <div className="grid gap-4">
      <div><LinkButton href={`/invoices/${id}`} variant="secondary">Back to invoice</LinkButton></div>
      <div className="mx-auto h-[75vh] w-full max-w-2xl overflow-hidden rounded-lg border border-line">
        <PosReceipt
          heading={invoice.number}
          data={{
            business: { name: business.name, address: business.address, phone: business.phone, gstin: business.gstin },
            invoice: {
              id: invoice.id,
              number: invoice.number,
              date: invoice.date.toISOString(),
              isGst: invoice.isGst,
              isInterState: invoice.isInterState,
              partyName: invoice.party?.name ?? null,
              subTotal: String(invoice.subTotal),
              discountAmt: String(invoice.discountAmt),
              cgstAmt: String(invoice.cgstAmt),
              sgstAmt: String(invoice.sgstAmt),
              igstAmt: String(invoice.igstAmt),
              roundOff: String(invoice.roundOff),
              total: String(invoice.total),
              lines: invoice.lines.map((l) => ({
                description: l.description,
                hsnCode: l.hsnCode,
                qty: String(l.qty),
                unit: l.unit,
                rate: String(l.rate),
                discountPct: String(l.discountPct),
                gstRatePct: String(l.gstRatePct),
                taxableValue: String(l.taxableValue),
                cgstAmt: String(l.cgstAmt),
                sgstAmt: String(l.sgstAmt),
                igstAmt: String(l.igstAmt),
                lineTotal: String(l.lineTotal),
              })),
              payments: paid > 0 ? [{ mode: 'Received', amount: paid }] : [],
              change: 0,
            },
          }}
        />
      </div>
    </div>
  )
}
