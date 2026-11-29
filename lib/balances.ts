import Decimal from 'decimal.js'
import { prisma } from './db'
import { money } from './gst'


/** Outstanding balance per party (positive = they owe us).
 *  Pass `asOf` to get a point-in-time snapshot (used by balance sheet). */
export async function partyOutstanding(
  businessId: string,
  asOf?: Date,
): Promise<Map<string, Decimal>> {
  const df = asOf ? { lt: asOf } : undefined

  const parties = await prisma.party.findMany({
    where: { businessId },
    select: { id: true, type: true, openingBalance: true },
  })

  const grouped = await prisma.invoice.groupBy({
    by: ['partyId'],
    where: { businessId, status: { not: 'CANCELLED' }, ...(df ? { date: df } : {}) },
    _sum: { total: true, amountPaid: true },
  })

  const creditNoteGrouped = await prisma.creditNote.groupBy({
    by: ['partyId'],
    where: { businessId, ...(df ? { date: df } : {}) },
    _sum: { total: true, amountApplied: true },
  })

  // Advance (unallocated) payments — payment.amount minus sum of allocations
  const paymentTotals = await prisma.payment.groupBy({
    by: ['partyId'],
    where: { businessId, ...(df ? { date: df } : {}) },
    _sum: { amount: true },
  })

  const allocationTotals = await prisma.paymentAllocation.groupBy({
    by: ['paymentId'],
    where: { payment: { businessId, ...(df ? { date: df } : {}) } },
    _sum: { amount: true },
  })

  // Build paymentId → partyId map
  const payments = await prisma.payment.findMany({
    where: { businessId, ...(df ? { date: df } : {}) },
    select: { id: true, partyId: true },
  })
  const paymentPartyMap = new Map(payments.map((p) => [p.id, p.partyId]))

  // Sum allocated amounts per party
  const allocatedByParty = new Map<string, Decimal>()
  for (const row of allocationTotals) {
    const partyId = paymentPartyMap.get(row.paymentId)
    if (!partyId) continue
    const current = allocatedByParty.get(partyId) ?? new Decimal(0)
    allocatedByParty.set(partyId, current.plus(money(row._sum.amount ?? 0)))
  }

  const map = new Map<string, Decimal>()

  for (const party of parties) {
    const opening = party.type === 'SUPPLIER' ? new Decimal(0) : money(party.openingBalance)
    map.set(party.id, opening)
  }

  for (const row of grouped) {
    if (!row.partyId) continue  // skip walk-in invoices (no party)
    const total = money(row._sum.total ?? 0)
    const paid = money(row._sum.amountPaid ?? 0)
    const current = map.get(row.partyId) ?? new Decimal(0)
    map.set(row.partyId, money(current.plus(total).minus(paid)))
  }

  // Subtract unapplied credit note amounts from receivables
  for (const row of creditNoteGrouped) {
    const issued = money(row._sum.total ?? 0)
    const applied = money(row._sum.amountApplied ?? 0)
    const unapplied = issued.minus(applied)
    if (unapplied.greaterThan(0)) {
      const current = map.get(row.partyId) ?? new Decimal(0)
      map.set(row.partyId, money(current.minus(unapplied)))
    }
  }

  // Subtract advance payments (unallocated portion)
  for (const row of paymentTotals) {
    if (!row.partyId) continue // walk-in POS payments have no party
    const totalPaid = money(row._sum.amount ?? 0)
    const allocated = allocatedByParty.get(row.partyId) ?? new Decimal(0)
    const advance = totalPaid.minus(allocated)
    if (advance.greaterThan(0)) {
      const current = map.get(row.partyId) ?? new Decimal(0)
      map.set(row.partyId, money(current.minus(advance)))
    }
  }

  return map
}

export interface SupplierStatementRow {
  date: Date
  kind: 'PURCHASE' | 'PAYMENT' | 'DEBIT_NOTE'
  id: string
  ref: string | null
  mode: string | null
  debit: Decimal
  credit: Decimal
  balance: Decimal
}

export interface SupplierStatement {
  opening: Decimal
  rows: SupplierStatementRow[]
  closing: Decimal
}

export async function supplierStatement(
  businessId: string,
  partyId: string,
): Promise<SupplierStatement> {
  const party = await prisma.party.findFirst({ where: { id: partyId, businessId } })
  if (!party) return { opening: new Decimal(0), rows: [], closing: new Decimal(0) }

  // Positive means we owe the supplier, like the bills below. Only a pure supplier carries an opening balance,
  // which is the same rule supplierOutstanding uses, so the statement's closing equals the supplier's dues.
  const opening = party.type === 'SUPPLIER' ? money(party.openingBalance) : new Decimal(0)

  const purchases = await prisma.purchase.findMany({
    where: { partyId, businessId, status: { not: 'CANCELLED' } },
    select: { id: true, billNo: true, date: true, total: true, createdAt: true },
  })

  const payments = await prisma.purchasePayment.findMany({
    where: { partyId, businessId },
    select: { id: true, date: true, amount: true, discount: true, mode: true, reference: true, createdAt: true },
  })

  const debitNotes = await prisma.debitNote.findMany({
    where: { partyId, businessId },
    select: { id: true, number: true, date: true, total: true, createdAt: true },
  })

  type SortableRow = SupplierStatementRow & { sortDate: Date; sortCreatedAt: Date; sortKind: number }
  const allRows: SortableRow[] = []

  for (const p of purchases) {
    allRows.push({
      date: p.date,
      kind: 'PURCHASE',
      id: p.id,
      ref: p.billNo,
      mode: null,
      debit: money(p.total),
      credit: new Decimal(0),
      balance: new Decimal(0),
      sortDate: p.date,
      sortCreatedAt: p.createdAt,
      sortKind: 0,
    })
  }

  for (const pay of payments) {
    allRows.push({
      date: pay.date,
      kind: 'PAYMENT',
      id: pay.id,
      ref: pay.reference ?? null,
      mode: pay.mode,
      debit: new Decimal(0),
      // What the supplier knocked off settles the bill like cash does
      credit: money(pay.amount).plus(money(pay.discount)),
      balance: new Decimal(0),
      sortDate: pay.date,
      sortCreatedAt: pay.createdAt,
      sortKind: 1,
    })
  }

  for (const dn of debitNotes) {
    allRows.push({
      date: dn.date,
      kind: 'DEBIT_NOTE',
      id: dn.id,
      ref: dn.number,
      mode: null,
      debit: new Decimal(0),
      credit: money(dn.total),
      balance: new Decimal(0),
      sortDate: dn.date,
      sortCreatedAt: dn.createdAt,
      sortKind: 2,
    })
  }

  allRows.sort((a, b) => {
    const d = a.sortDate.getTime() - b.sortDate.getTime()
    if (d !== 0) return d
    const k = a.sortKind - b.sortKind
    if (k !== 0) return k
    return a.sortCreatedAt.getTime() - b.sortCreatedAt.getTime()
  })

  let balance = opening
  for (const row of allRows) {
    balance = money(balance.plus(row.debit).minus(row.credit))
    row.balance = balance
  }

  return { opening, rows: allRows, closing: balance }
}

/** Outstanding payable per supplier (positive = we owe them). */
export async function supplierOutstanding(
  businessId: string,
): Promise<Map<string, Decimal>> {
  const parties = await prisma.party.findMany({
    where: { businessId, type: { in: ['SUPPLIER', 'BOTH'] } },
    select: { id: true, type: true, openingBalance: true },
  })

  const purchaseGrouped = await prisma.purchase.groupBy({
    by: ['partyId'],
    where: { businessId, status: { not: 'CANCELLED' } },
    _sum: { total: true, amountPaid: true },
  })

  // Advance (unallocated) purchase payments
  const ppTotals = await prisma.purchasePayment.groupBy({
    by: ['partyId'],
    where: { businessId },
    _sum: { amount: true, discount: true },
  })

  const ppAllocTotals = await prisma.purchasePaymentAllocation.groupBy({
    by: ['paymentId'],
    where: { payment: { businessId } },
    _sum: { amount: true },
  })

  const ppPayments = await prisma.purchasePayment.findMany({
    where: { businessId },
    select: { id: true, partyId: true },
  })
  const ppPartyMap = new Map(ppPayments.map((p) => [p.id, p.partyId]))

  const ppAllocatedByParty = new Map<string, Decimal>()
  for (const row of ppAllocTotals) {
    const partyId = ppPartyMap.get(row.paymentId)
    if (!partyId) continue
    const current = ppAllocatedByParty.get(partyId) ?? new Decimal(0)
    ppAllocatedByParty.set(partyId, current.plus(money(row._sum.amount ?? 0)))
  }

  // Unapplied debit notes
  const debitNoteGrouped = await prisma.debitNote.groupBy({
    by: ['partyId'],
    where: { businessId },
    _sum: { total: true, amountApplied: true },
  })

  const map = new Map<string, Decimal>()

  for (const party of parties) {
    // A supplier's opening balance is money we owe, so it counts as outstanding (positive), like unpaid bills
    const opening = party.type === 'SUPPLIER' ? money(party.openingBalance) : new Decimal(0)
    map.set(party.id, opening)
  }

  for (const row of purchaseGrouped) {
    const due = money(row._sum.total ?? 0).minus(money(row._sum.amountPaid ?? 0))
    const current = map.get(row.partyId) ?? new Decimal(0)
    map.set(row.partyId, money(current.plus(due)))
  }

  // Subtract advance purchase payments (unallocated portion)
  for (const row of ppTotals) {
    const totalPaid = money(row._sum.amount ?? 0).plus(money(row._sum.discount ?? 0))
    const allocated = ppAllocatedByParty.get(row.partyId) ?? new Decimal(0)
    const advance = totalPaid.minus(allocated)
    if (advance.greaterThan(0)) {
      const current = map.get(row.partyId) ?? new Decimal(0)
      map.set(row.partyId, money(current.minus(advance)))
    }
  }

  // Subtract unapplied debit note amounts
  for (const row of debitNoteGrouped) {
    const issued = money(row._sum.total ?? 0)
    const applied = money(row._sum.amountApplied ?? 0)
    const unapplied = issued.minus(applied)
    if (unapplied.greaterThan(0)) {
      const current = map.get(row.partyId) ?? new Decimal(0)
      map.set(row.partyId, money(current.minus(unapplied)))
    }
  }

  return map
}

export async function totalLoanOutstanding(businessId: string): Promise<Decimal> {
  const loans = await prisma.loan.findMany({
    where: { businessId, status: 'ACTIVE' },
    select: { principalAmt: true, payments: { select: { amount: true, type: true } } },
  })

  let total = new Decimal(0)
  for (const loan of loans) {
    // Only EMI, PRINCIPAL, OTHER payments reduce principal; INTEREST payments do not
    const paid = loan.payments
      .filter((p) => p.type !== 'INTEREST')
      .reduce((acc, p) => acc.plus(money(p.amount)), new Decimal(0))
    const outstanding = money(loan.principalAmt).minus(paid)
    if (outstanding.greaterThan(0)) total = total.plus(outstanding)
  }
  return money(total)
}

export interface StatementRow {
  date: Date
  kind: 'INVOICE' | 'PAYMENT' | 'CREDIT_NOTE'
  id: string
  ref: string | null
  mode: string | null
  debit: Decimal
  credit: Decimal
  balance: Decimal
}

export interface PartyStatement {
  opening: Decimal
  rows: StatementRow[]
  closing: Decimal
}

export async function partyStatement(
  businessId: string,
  partyId: string,
): Promise<PartyStatement> {
  const party = await prisma.party.findFirst({
    where: { id: partyId, businessId },
  })
  if (!party) return { opening: new Decimal(0), rows: [], closing: new Decimal(0) }

  const opening = party.type === 'SUPPLIER' ? money(0) : money(party.openingBalance)

  const invoices = await prisma.invoice.findMany({
    where: { partyId, businessId, status: { not: 'CANCELLED' } },
    select: { id: true, number: true, date: true, total: true, createdAt: true },
  })

  const payments = await prisma.payment.findMany({
    where: { partyId, businessId },
    select: { id: true, date: true, amount: true, mode: true, reference: true, createdAt: true },
  })

  const creditNotes = await prisma.creditNote.findMany({
    where: { partyId, businessId },
    select: { id: true, number: true, date: true, total: true, createdAt: true },
  })

  type SortableRow = StatementRow & { sortDate: Date; sortCreatedAt: Date; sortKind: number }
  const allRows: SortableRow[] = []

  for (const inv of invoices) {
    allRows.push({
      date: inv.date,
      kind: 'INVOICE',
      id: inv.id,
      ref: inv.number,
      mode: null,
      debit: money(inv.total),
      credit: new Decimal(0),
      balance: new Decimal(0),
      sortDate: inv.date,
      sortCreatedAt: inv.createdAt,
      sortKind: 0,
    })
  }

  for (const pay of payments) {
    allRows.push({
      date: pay.date,
      kind: 'PAYMENT',
      id: pay.id,
      ref: pay.reference ?? null,
      mode: pay.mode,
      debit: new Decimal(0),
      credit: money(pay.amount),
      balance: new Decimal(0),
      sortDate: pay.date,
      sortCreatedAt: pay.createdAt,
      sortKind: 1,
    })
  }

  for (const cn of creditNotes) {
    allRows.push({
      date: cn.date,
      kind: 'CREDIT_NOTE',
      id: cn.id,
      ref: cn.number,
      mode: null,
      debit: new Decimal(0),
      credit: money(cn.total),
      balance: new Decimal(0),
      sortDate: cn.date,
      sortCreatedAt: cn.createdAt,
      sortKind: 2,
    })
  }

  allRows.sort((a, b) => {
    const d = a.sortDate.getTime() - b.sortDate.getTime()
    if (d !== 0) return d
    const k = a.sortKind - b.sortKind
    if (k !== 0) return k
    return a.sortCreatedAt.getTime() - b.sortCreatedAt.getTime()
  })

  let balance = opening
  for (const row of allRows) {
    balance = money(balance.plus(row.debit).minus(row.credit))
    row.balance = balance
  }

  return { opening, rows: allRows, closing: balance }
}

export async function totalPayable(businessId: string, asOf?: Date): Promise<Decimal> {
  const df = asOf ? { lt: asOf } : undefined

  const purchaseSums = await prisma.purchase.aggregate({
    where: { businessId, status: { not: 'CANCELLED' }, ...(df ? { date: df } : {}) },
    _sum: { total: true, amountPaid: true },
  })

  const supplierOpenings = await prisma.party.aggregate({
    where: { businessId, type: 'SUPPLIER' },
    _sum: { openingBalance: true },
  })

  // Total purchase payments
  const ppTotal = await prisma.purchasePayment.aggregate({
    where: { businessId, ...(df ? { date: df } : {}) },
    _sum: { amount: true, discount: true },
  })
  const ppAllocTotal = await prisma.purchasePaymentAllocation.aggregate({
    where: { payment: { businessId, ...(df ? { date: df } : {}) } },
    _sum: { amount: true },
  })
  const advancePaid = money(ppTotal._sum.amount ?? 0).plus(money(ppTotal._sum.discount ?? 0)).minus(money(ppAllocTotal._sum.amount ?? 0))

  // Unapplied debit notes
  const dnSums = await prisma.debitNote.aggregate({
    where: { businessId, ...(df ? { date: df } : {}) },
    _sum: { total: true, amountApplied: true },
  })
  const unappliedDebitNotes = money(dnSums._sum.total ?? 0).minus(money(dnSums._sum.amountApplied ?? 0))

  const totalBilled = money(purchaseSums._sum.total ?? 0)
  const totalPaid = money(purchaseSums._sum.amountPaid ?? 0)
  const openingOwed = money(supplierOpenings._sum.openingBalance ?? 0)

  return money(totalBilled.minus(totalPaid).plus(openingOwed).minus(advancePaid).minus(unappliedDebitNotes))
}

export async function totalReceivable(businessId: string, asOf?: Date): Promise<Decimal> {
  const outstanding = await partyOutstanding(businessId, asOf)
  let total = new Decimal(0)
  for (const amt of outstanding.values()) {
    if (amt.greaterThan(0)) {
      total = total.plus(amt)
    }
  }
  return money(total)
}
