import Link from 'next/link'
import { requireOwnerBusiness } from '@/lib/roles'
import { dayBook } from '@/lib/daybook'
import { formatINR } from '@/lib/gst'
import { todayISTString } from '@/lib/dates'
import { PAYMENT_MODE_LABEL } from '@/lib/invoice-display'
import { PageHeader, Card, CardHeader, Table, Td, Input, Button, Field } from '@/components/ui'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Day book — Accountant' }

export default async function DayBookPage(props: { searchParams: Promise<{ date?: string }> }) {
  const { date } = await props.searchParams
  const { business } = await requireOwnerBusiness()

  const day = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : todayISTString()
  const d = await dayBook(business.id, new Date(day + 'T00:00:00Z'))

  const none =
    d.invoices.length + d.creditNotes.length + d.purchases.length + d.debitNotes.length + d.receipts.length +
    d.payments.length + d.expenses.length + d.loanPayments.length + d.loans.length + d.transfers.length === 0
  const inr = (v: { toString(): string }) => `₹${formatINR(v as never)}`
  const mode = (m: string) => PAYMENT_MODE_LABEL[m as keyof typeof PAYMENT_MODE_LABEL] ?? m

  function Section({ title, rows }: { title: string; rows: { key: string; left: React.ReactNode; right: string }[] }) {
    if (rows.length === 0) return null
    return (
      <Card>
        <CardHeader title={title} />
        <Table>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="hover:bg-canvas">
                <Td>{r.left}</Td>
                <Td numeric>{r.right}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
    )
  }

  return (
    <div className="grid max-w-3xl gap-6">
      <PageHeader title="Day book" description="Everything that happened on one day." />

      <Card className="p-4">
        <form className="flex flex-wrap items-end gap-3">
          <Field label="Day" htmlFor="date"><Input id="date" name="date" type="date" defaultValue={day} /></Field>
          <Button type="submit">Show</Button>
        </form>
      </Card>

      {none && <Card className="p-6 text-sm text-muted">Nothing was recorded on this day.</Card>}

      <Section title="Sales" rows={d.invoices.map((i) => ({
        key: i.id,
        left: <><Link href={`/invoices/${i.id}`} className="font-medium text-brand hover:underline">{i.number}</Link> · {i.party?.name ?? 'Walk-in customer'}{i.status === 'CANCELLED' && ' (cancelled)'}</>,
        right: inr(i.total),
      }))} />
      <Section title="Sales returns" rows={d.creditNotes.map((n) => ({ key: n.id, left: <>{n.number} · {n.party.name}</>, right: inr(n.total) }))} />
      <Section title="Purchases" rows={d.purchases.map((p) => ({ key: p.id, left: <><Link href={`/purchases/${p.id}`} className="font-medium text-brand hover:underline">Bill {p.billNo}</Link> · {p.party.name}{p.status === 'CANCELLED' && ' (cancelled)'}</>, right: inr(p.total) }))} />
      <Section title="Purchase returns" rows={d.debitNotes.map((n) => ({ key: n.id, left: <>{n.number} · {n.party.name}</>, right: inr(n.total) }))} />
      <Section title="Money in" rows={d.receipts.map((p) => ({ key: p.id, left: <>{p.party?.name ?? 'Walk-in customer'} · {mode(p.mode)}{p.account ? ` · ${p.account.name}` : ''}{p.mode === 'CHEQUE' && p.chequeStatus !== 'CLEARED' ? ' · not cleared yet' : ''}</>, right: inr(p.amount) }))} />
      <Section title="Money out" rows={d.payments.map((p) => ({ key: p.id, left: <>{p.party.name} · {mode(p.mode)}{p.account ? ` · ${p.account.name}` : ''}</>, right: inr(p.amount) }))} />
      <Section title="Expenses" rows={d.expenses.map((e) => ({ key: e.id, left: <>{e.category}{e.note ? ` — ${e.note}` : ''} · {mode(e.mode)}</>, right: inr(e.amount) }))} />
      <Section title="Loans" rows={[
        ...d.loans.map((l) => ({ key: `l${l.id}`, left: <>Loan received from {l.lenderName}</>, right: inr(l.principalAmt) })),
        ...d.loanPayments.map((l) => ({ key: l.id, left: <>Repayment to {l.loan.lenderName} ({l.type.toLowerCase()})</>, right: inr(l.amount) })),
      ]} />
      <Section title="Moved between accounts" rows={d.transfers.map((t) => ({ key: t.id, left: <>{t.fromAccount.name} → {t.toAccount.name}{t.note ? ` · ${t.note}` : ''}</>, right: inr(t.amount) }))} />
    </div>
  )
}
