import Decimal from 'decimal.js'
import { prisma } from './db'
import { partyOutstanding } from './balances'

const dec = (v: { toString(): string } | null | undefined) => new Decimal(v == null ? 0 : v.toString())

export interface AgeingRow {
  partyId: string
  name: string
  phone: string | null
  /** Balance the customer already owed when the books began. */
  opening: Decimal
  /** Unpaid invoice balances by age since the invoice date. */
  days0to30: Decimal
  days31to60: Decimal
  over60: Decimal
  /** Advances and unapplied credit notes (zero or negative). */
  credits: Decimal
  total: Decimal
}

const DAY = 86_400_000

/** What each customer owes, split by how old the unpaid invoices are. Largest total first. */
export async function customerAgeing(businessId: string, today: Date): Promise<AgeingRow[]> {
  const [parties, invoices, outstanding] = await Promise.all([
    prisma.party.findMany({
      where: { businessId, type: { not: 'SUPPLIER' } },
      select: { id: true, name: true, phone: true, openingBalance: true },
    }),
    prisma.invoice.findMany({
      where: { businessId, status: { in: ['UNPAID', 'PARTIAL'] }, partyId: { not: null } },
      select: { partyId: true, date: true, total: true, amountPaid: true },
    }),
    partyOutstanding(businessId),
  ])

  const rows = new Map<string, AgeingRow>()
  for (const p of parties) {
    rows.set(p.id, {
      partyId: p.id, name: p.name, phone: p.phone,
      opening: dec(p.openingBalance),
      days0to30: new Decimal(0), days31to60: new Decimal(0), over60: new Decimal(0),
      credits: new Decimal(0), total: new Decimal(0),
    })
  }
  for (const inv of invoices) {
    const row = rows.get(inv.partyId!)
    if (!row) continue
    const due = dec(inv.total).minus(dec(inv.amountPaid))
    if (due.lessThanOrEqualTo(0)) continue
    const age = Math.floor((today.getTime() - inv.date.getTime()) / DAY)
    if (age <= 30) row.days0to30 = row.days0to30.plus(due)
    else if (age <= 60) row.days31to60 = row.days31to60.plus(due)
    else row.over60 = row.over60.plus(due)
  }
  for (const row of rows.values()) {
    row.total = outstanding.get(row.partyId) ?? new Decimal(0)
    // Whatever is left after the unpaid invoices and the opening balance is a credit held for the customer
    row.credits = row.total.minus(row.opening).minus(row.days0to30).minus(row.days31to60).minus(row.over60)
  }
  return [...rows.values()]
    .filter((r) => !r.total.isZero() || !r.opening.isZero() || !r.days0to30.plus(r.days31to60).plus(r.over60).isZero())
    .sort((a, b) => b.total.comparedTo(a.total))
}
