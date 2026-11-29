import { requireOwnerBusiness } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { accountOptions } from '@/lib/accounts'
import { journalAccountOptions } from '@/lib/ledger'
import { EXPENSE_CATEGORIES } from '@/lib/schemas/expense'
import { todayISTString } from '@/lib/dates'
import { VoucherForm } from '@/components/voucher-form'
import { JournalForm } from '@/components/journal-form'
import { PageHeader, Card, LinkButton } from '@/components/ui'
import { createMoneyVoucherAction, createJournalAction } from '../actions'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'New entry — Accountant' }

const KINDS = {
  CAPITAL_IN: { title: 'Capital introduced', description: 'Money you, the owner, put into the business.' },
  DRAWINGS: { title: 'Owner drawings', description: 'Money you, the owner, took out for yourself. It is not an expense.' },
  OTHER_INCOME: { title: 'Other income', description: 'Interest, commission or anything received that is not a sale.' },
  JOURNAL: { title: 'Journal entry', description: 'A manual entry between any two accounts. Debits must equal credits. For your accountant.' },
} as const
type Kind = keyof typeof KINDS

export default async function NewVoucherPage(props: { searchParams: Promise<{ kind?: string }> }) {
  const { kind: kindParam } = await props.searchParams
  const { business } = await requireOwnerBusiness()
  const kind: Kind = kindParam && kindParam in KINDS ? (kindParam as Kind) : 'CAPITAL_IN'
  const today = todayISTString()

  return (
    <div className="grid max-w-3xl gap-6">
      <PageHeader
        title={KINDS[kind].title}
        description={KINDS[kind].description}
        action={<LinkButton href="/vouchers" variant="secondary">Back</LinkButton>}
      />
      <div className="flex flex-wrap gap-2 text-sm" aria-label="Kind of entry">
        {(Object.keys(KINDS) as Kind[]).map((k) => (
          <LinkButton key={k} href={`/vouchers/new?kind=${k}`} variant={k === kind ? 'primary' : 'secondary'} size="sm">{KINDS[k].title}</LinkButton>
        ))}
      </div>
      <Card className="p-5">
        {kind === 'JOURNAL' ? (
          <JournalForm
            today={today}
            action={createJournalAction}
            accounts={await journalAccountOptions(prisma, business.id, EXPENSE_CATEGORIES)}
          />
        ) : (
          <VoucherForm
            kind={kind}
            today={today}
            action={createMoneyVoucherAction}
            accounts={await accountOptions(business.id)}
            categories={[
              ...new Set([
                'Interest received', 'Commission', 'Rent received', 'Scrap sale',
                ...(await prisma.ledgerAccount.findMany({ where: { businessId: business.id, key: { startsWith: 'INC:' } }, select: { name: true } })).map((a) => a.name),
              ]),
            ]}
          />
        )}
      </Card>
    </div>
  )
}
