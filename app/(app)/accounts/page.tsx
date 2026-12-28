import Link from 'next/link'
import { requireOwnerBusiness } from '@/lib/roles'
import { accountBalances } from '@/lib/accounts'
import { formatRupees } from '@/lib/gst'
import { todayIST, todayISTString } from '@/lib/dates'
import { PageHeader, Card, CardHeader, Table, Th, Td, Badge, Button, Input, FormError } from '@/components/ui'
import { AddAccountForm, TransferForm } from '@/components/account-forms'
import { setOpeningBalanceAction } from './actions'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Accounts — Accountant' }

export default async function AccountsPage(props: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await props.searchParams
  const { business } = await requireOwnerBusiness()

  const tomorrow = new Date(todayIST().getTime() + 86_400_000)
  const summary = await accountBalances(business.id, tomorrow)
  const total = summary.cash.plus(summary.bank)

  return (
    <div className="grid max-w-4xl gap-6">
      <PageHeader title="Accounts" description="Where your money is: cash in hand and each bank or UPI account." />

      {error === 'bad-amount' && <FormError message="Enter a valid amount." />}

      <div className="grid gap-4 sm:grid-cols-3">
        <Card className="p-4">
          <p className="text-xs text-muted">Cash in hand</p>
          <p className="money mt-1 text-2xl font-bold">{formatRupees(summary.cash)}</p>
          {summary.cash.isNegative() && (
            <p className="mt-1 text-xs text-danger">
              Cash can&apos;t be below zero. A bank or UPI payment may be entered as cash, or money in is missing.{' '}
              <Link href="/payments?mode=CASH" className="font-medium underline">Check cash payments</Link>
            </p>
          )}
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted">In the bank</p>
          <p className="money mt-1 text-2xl font-bold">{formatRupees(summary.bank)}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted">Cheques waiting to clear</p>
          <p className="money mt-1 text-2xl font-bold">{formatRupees(summary.chequesInHand)}</p>
          <Link href="/cheques" className="text-xs text-brand hover:underline">Manage cheques</Link>
        </Card>
      </div>

      <Card>
        <CardHeader title="Your accounts" description={`${formatRupees(total)} in total, not counting cheques waiting to clear.`} />
        <Table>
          <thead>
            <tr>
              <Th>Account</Th>
              <Th numeric>Balance</Th>
              <Th>Started with</Th>
              <Th><span className="sr-only">Cash book</span></Th>
            </tr>
          </thead>
          <tbody>
            {summary.accounts.map((a) => (
              <tr key={a.id} className="hover:bg-canvas">
                <Td>
                  <span className="font-medium">{a.name}</span>
                  <Badge tone="neutral" className="ml-2">{a.type === 'CASH' ? 'Cash' : 'Bank'}</Badge>
                </Td>
                <Td numeric className={a.balance.isNegative() ? 'text-danger' : ''}>{formatRupees(a.balance)}</Td>
                <Td>
                  <form action={setOpeningBalanceAction} className="flex items-center gap-2">
                    <input type="hidden" name="accountId" value={a.id} />
                    <Input
                      name="openingBalance"
                      type="number"
                      step="0.01"
                      min="0"
                      defaultValue={a.opening.toFixed(2)}
                      aria-label={`Balance of ${a.name} when you started`}
                      className="w-32"
                    />
                    <Button type="submit" variant="ghost" size="sm">Save</Button>
                  </form>
                </Td>
                <Td>
                  <Link href={`/reports/cashbook?account=${a.id}`} className="text-sm text-brand hover:underline">Cash book</Link>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
        <p className="px-4 pb-3 text-xs text-muted">
          “Started with” is the balance you had when you began using this app. It becomes part of your starting capital on the balance sheet.
        </p>
      </Card>

      {summary.accounts.length > 1 && (
        <Card className="p-6">
          <h2 className="mb-1 text-sm font-semibold">Move money between accounts</h2>
          <p className="mb-4 text-sm text-muted">For example, cash you took to the bank.</p>
          <TransferForm accounts={summary.accounts.map((a) => ({ id: a.id, name: a.name }))} today={todayISTString()} />
        </Card>
      )}

      <Card className="p-6">
        <h2 className="mb-4 text-sm font-semibold">Add an account</h2>
        <AddAccountForm />
      </Card>
    </div>
  )
}
