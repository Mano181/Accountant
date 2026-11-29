import { prisma } from './db'

/** Everything that happened on one calendar day (a UTC-midnight date), grouped by kind. */
export async function dayBook(businessId: string, day: Date) {
  const on = day
  const [invoices, creditNotes, purchases, debitNotes, receipts, payments, expenses, loanPayments, loans, transfers] = await Promise.all([
    prisma.invoice.findMany({ where: { businessId, date: on }, include: { party: { select: { name: true } } }, orderBy: { createdAt: 'asc' } }),
    prisma.creditNote.findMany({ where: { businessId, date: on }, include: { party: { select: { name: true } } }, orderBy: { createdAt: 'asc' } }),
    prisma.purchase.findMany({ where: { businessId, date: on }, include: { party: { select: { name: true } } }, orderBy: { createdAt: 'asc' } }),
    prisma.debitNote.findMany({ where: { businessId, date: on }, include: { party: { select: { name: true } } }, orderBy: { createdAt: 'asc' } }),
    prisma.payment.findMany({ where: { businessId, date: on, writeOff: false }, include: { party: { select: { name: true } }, account: { select: { name: true } } }, orderBy: { createdAt: 'asc' } }),
    prisma.purchasePayment.findMany({ where: { businessId, date: on }, include: { party: { select: { name: true } }, account: { select: { name: true } } }, orderBy: { createdAt: 'asc' } }),
    prisma.expense.findMany({ where: { businessId, date: on }, include: { account: { select: { name: true } } }, orderBy: { createdAt: 'asc' } }),
    prisma.loanPayment.findMany({ where: { loan: { businessId }, date: on }, include: { loan: { select: { lenderName: true } }, account: { select: { name: true } } }, orderBy: { createdAt: 'asc' } }),
    prisma.loan.findMany({ where: { businessId, disbursalDate: on }, include: { account: { select: { name: true } } } }),
    prisma.accountTransfer.findMany({ where: { businessId, date: on }, include: { fromAccount: { select: { name: true } }, toAccount: { select: { name: true } } } }),
  ])
  return { invoices, creditNotes, purchases, debitNotes, receipts, payments, expenses, loanPayments, loans, transfers }
}
