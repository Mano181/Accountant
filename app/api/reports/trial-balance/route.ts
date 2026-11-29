import { requireOwnerBusiness } from '@/lib/roles'
import { periodTrialBalance } from '@/lib/ledger-reports'
import { csvDownload, parseDateParam } from '@/lib/csv'
import { indianFYStart, indianFYEnd } from '@/lib/reports'
import { todayIST, todayISTString } from '@/lib/dates'

const GROUP_LABEL = { ASSET: 'Asset', LIABILITY: 'Liability', EQUITY: 'Capital', INCOME: 'Income', EXPENSE: 'Expense' } as const

export async function GET(req: Request) {
  const { business } = await requireOwnerBusiness()
  const sp = new URL(req.url).searchParams
  const now = todayIST()
  const from = parseDateParam(sp.get('from')) ?? indianFYStart(now)
  const to = parseDateParam(sp.get('to')) ?? indianFYEnd(now)

  const rows = await periodTrialBalance(business.id, from, to)
  // Plain numbers (no thousands separators) so each amount stays in one column
  const side = (n: { isNegative(): boolean; abs(): { toFixed(d: number): string } }, wantDebit: boolean) =>
    n.isNegative() === !wantDebit ? n.abs().toFixed(2) : ''
  return csvDownload(
    `trial-balance-${todayISTString()}.csv`,
    ['Account', 'Type', 'Opening debit', 'Opening credit', 'Debits', 'Credits', 'Closing debit', 'Closing credit'],
    rows.map((r) => [
      r.name,
      GROUP_LABEL[r.group],
      r.opening.isZero() ? '' : side(r.opening, true),
      r.opening.isZero() ? '' : side(r.opening, false),
      r.debit.isZero() ? '' : r.debit.toFixed(2),
      r.credit.isZero() ? '' : r.credit.toFixed(2),
      r.closing.isZero() ? '' : side(r.closing, true),
      r.closing.isZero() ? '' : side(r.closing, false),
    ]),
  )
}
