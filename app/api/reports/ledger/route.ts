import { requireOwnerBusiness } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { accountLedger } from '@/lib/ledger-reports'
import { csvDownload } from '@/lib/csv'
import { todayISTString } from '@/lib/dates'

export async function GET(req: Request) {
  const { business } = await requireOwnerBusiness()
  const sp = new URL(req.url).searchParams
  const key = sp.get('account') ?? ''
  const party = sp.get('party') || undefined

  const account = await prisma.ledgerAccount.findFirst({ where: { businessId: business.id, key }, select: { name: true } })
  if (!account) return new Response('Choose an account', { status: 400 })

  const lines = await accountLedger(business.id, key, party ? { partyId: party } : {})
  return csvDownload(
    `ledger-${account.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-${todayISTString()}.csv`,
    ['Date', 'Entry', 'Debit', 'Credit', 'Balance (debit positive)'],
    lines.map((l) => [
      l.date.getUTCFullYear() <= 1970 ? 'Opening' : l.date.toISOString().slice(0, 10),
      l.narration,
      l.debit.isZero() ? '' : l.debit.toFixed(2),
      l.credit.isZero() ? '' : l.credit.toFixed(2),
      l.balance.toFixed(2),
    ]),
  )
}
