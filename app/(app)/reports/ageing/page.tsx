import Link from 'next/link'
import { requireOwnerBusiness } from '@/lib/roles'
import { customerAgeing } from '@/lib/ageing'
import { formatINR } from '@/lib/gst'
import { todayIST } from '@/lib/dates'
import { whatsappLink } from '@/lib/whatsapp'
import { PageHeader, Card, Table, Th, Td, EmptyState } from '@/components/ui'
import Decimal from 'decimal.js'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Dues by age — Accountant' }

export default async function AgeingPage() {
  const { business } = await requireOwnerBusiness()
  const rows = await customerAgeing(business.id, todayIST())

  const sum = (pick: (r: (typeof rows)[number]) => Decimal) => rows.reduce((s, r) => s.plus(pick(r)), new Decimal(0))
  const money = (d: Decimal) => (d.isZero() ? '—' : `${d.isNegative() ? '−' : ''}₹${formatINR(d.abs())}`)

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Dues by age"
        description="How long each customer's unpaid invoices have been waiting, counted from the invoice date."
        action={<Link href="/receivables" className="text-sm text-brand hover:underline">Customer dues</Link>}
      />
      <Card>
        {rows.length === 0 ? (
          <EmptyState title="Nobody owes you anything" description="Unpaid invoices will be listed here by age." />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Customer</Th>
                <Th numeric>Opening balance</Th>
                <Th numeric>0–30 days</Th>
                <Th numeric>31–60 days</Th>
                <Th numeric>Over 60 days</Th>
                <Th numeric>Advances and credits</Th>
                <Th numeric>Total due</Th>
                <Th><span className="sr-only">Reminder</span></Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.partyId} className="hover:bg-canvas">
                  <Td><Link href={`/receivables/${r.partyId}`} className="font-medium text-brand hover:underline">{r.name}</Link></Td>
                  <Td numeric>{money(r.opening)}</Td>
                  <Td numeric>{money(r.days0to30)}</Td>
                  <Td numeric>{money(r.days31to60)}</Td>
                  <Td numeric className={r.over60.isZero() ? '' : 'font-medium text-danger'}>{money(r.over60)}</Td>
                  <Td numeric className="text-muted">{money(r.credits)}</Td>
                  <Td numeric className="font-semibold">{money(r.total)}</Td>
                  <Td>
                    {r.total.greaterThan(0) && (
                      <a
                        href={whatsappLink(r.phone, `Hello ${r.name}, a gentle reminder from ${business.name}: ₹${formatINR(r.total)} is pending. Please pay when you can. Thank you.`)}
                        target="_blank"
                        rel="noreferrer"
                        className="text-sm text-brand hover:underline"
                        aria-label={`Send ${r.name} a WhatsApp reminder`}
                      >
                        Remind
                      </a>
                    )}
                  </Td>
                </tr>
              ))}
              <tr className="border-t border-line font-semibold">
                <Td>Total</Td>
                <Td numeric>{money(sum((r) => r.opening))}</Td>
                <Td numeric>{money(sum((r) => r.days0to30))}</Td>
                <Td numeric>{money(sum((r) => r.days31to60))}</Td>
                <Td numeric>{money(sum((r) => r.over60))}</Td>
                <Td numeric>{money(sum((r) => r.credits))}</Td>
                <Td numeric>{money(sum((r) => r.total))}</Td>
                <Td />
              </tr>
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  )
}
