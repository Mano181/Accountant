import * as XLSX from 'xlsx'
import { prisma } from './db'
import { accountBalances } from './accounts'

type Cell = string | number | boolean | null
const d = (v: Date | null | undefined): Cell => (v ? v.toISOString().slice(0, 10) : null)
const n = (v: { toString(): string } | null | undefined): Cell => (v == null ? null : Number(Number(v.toString()).toFixed(4)))

/**
 * Every record of one business as a single Excel workbook, one sheet per kind, in plain
 * columns, so the owner always holds a copy of their own books outside the app.
 */
export async function buildFullExport(businessId: string): Promise<{ file: Buffer; counts: Record<string, number> }> {
  const [
    items, parties, invoices, creditNotes, purchases, debitNotes, receipts, paid, expenses,
    loans, loanPayments, transfers, ledger, accounts, balances,
  ] = await Promise.all([
    prisma.item.findMany({ where: { businessId }, orderBy: { name: 'asc' } }),
    prisma.party.findMany({ where: { businessId }, orderBy: { name: 'asc' } }),
    prisma.invoice.findMany({ where: { businessId }, include: { party: { select: { name: true } }, lines: true }, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] }),
    prisma.creditNote.findMany({ where: { businessId }, include: { party: { select: { name: true } } }, orderBy: { date: 'asc' } }),
    prisma.purchase.findMany({ where: { businessId }, include: { party: { select: { name: true } }, lines: true }, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] }),
    prisma.debitNote.findMany({ where: { businessId }, include: { party: { select: { name: true } } }, orderBy: { date: 'asc' } }),
    prisma.payment.findMany({ where: { businessId }, include: { party: { select: { name: true } }, account: { select: { name: true } } }, orderBy: { date: 'asc' } }),
    prisma.purchasePayment.findMany({ where: { businessId }, include: { party: { select: { name: true } }, account: { select: { name: true } } }, orderBy: { date: 'asc' } }),
    prisma.expense.findMany({ where: { businessId }, include: { account: { select: { name: true } } }, orderBy: { date: 'asc' } }),
    prisma.loan.findMany({ where: { businessId }, orderBy: { disbursalDate: 'asc' } }),
    prisma.loanPayment.findMany({ where: { loan: { businessId } }, include: { loan: { select: { number: true, lenderName: true } } }, orderBy: { date: 'asc' } }),
    prisma.accountTransfer.findMany({ where: { businessId }, include: { fromAccount: { select: { name: true } }, toAccount: { select: { name: true } } }, orderBy: { date: 'asc' } }),
    prisma.stockLedger.findMany({ where: { businessId }, include: { item: { select: { name: true } } }, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] }),
    prisma.moneyAccount.findMany({ where: { businessId } }),
    accountBalances(businessId),
  ])

  const sheets: Record<string, Cell[][]> = {
    Items: [
      ['Name', 'HSN/SAC', 'Barcode', 'Category', 'Unit', 'Sale price', 'Wholesale price', 'Reference purchase price', 'GST %', 'Stock quantity', 'Average cost', 'Stock value', 'Low-stock level'],
      ...items.map((i) => [i.name, i.hsnCode, i.barcode, i.category, i.unit, n(i.salePrice), n(i.wholesalePrice), n(i.purchasePrice), n(i.gstRatePct), n(i.stockQty), n(i.avgCost), n(i.stockValue), n(i.lowStockAt)]),
    ],
    Parties: [
      ['Name', 'Type', 'Phone', 'Email', 'GSTIN', 'State code', 'Address', 'Opening balance', 'Price level', 'Credit limit'],
      ...parties.map((p) => [p.name, p.type, p.phone, p.email, p.gstin, p.stateCode, p.billingAddress, n(p.openingBalance), p.priceLevel, n(p.creditLimit)]),
    ],
    Invoices: [
      ['Number', 'Date', 'Customer', 'GST invoice', 'Taxable value', 'CGST', 'SGST', 'IGST', 'Round off', 'Total', 'Received', 'Status', 'Due date', 'E-way bill', 'Notes'],
      ...invoices.map((i) => [i.number, d(i.date), i.party?.name ?? 'Walk-in customer', i.isGst, n(i.subTotal), n(i.cgstAmt), n(i.sgstAmt), n(i.igstAmt), n(i.roundOff), n(i.total), n(i.amountPaid), i.status, d(i.dueDate), i.ewayBillNo, i.notes]),
    ],
    'Invoice lines': [
      ['Invoice', 'Date', 'Item / description', 'HSN/SAC', 'Quantity', 'Unit', 'Rate', 'Discount %', 'GST %', 'Taxable value', 'Line total'],
      ...invoices.flatMap((i) => i.lines.map((l) => [i.number, d(i.date), l.description, l.hsnCode, n(l.qty), l.unit, n(l.rate), n(l.discountPct), n(l.gstRatePct), n(l.taxableValue), n(l.lineTotal)])),
    ],
    'Credit notes': [
      ['Number', 'Date', 'Customer', 'Taxable value', 'CGST', 'SGST', 'IGST', 'Total', 'Applied', 'Reason'],
      ...creditNotes.map((c) => [c.number, d(c.date), c.party.name, n(c.subTotal), n(c.cgstAmt), n(c.sgstAmt), n(c.igstAmt), n(c.total), n(c.amountApplied), c.reason]),
    ],
    Purchases: [
      ['Bill no', 'Date', 'Supplier', 'Taxable value', 'CGST', 'SGST', 'IGST', 'Round off', 'Total', 'Paid', 'Status', 'Reverse charge', 'Due date', 'Notes'],
      ...purchases.map((p) => [p.billNo, d(p.date), p.party.name, n(p.subTotal), n(p.cgstAmt), n(p.sgstAmt), n(p.igstAmt), n(p.roundOff), n(p.total), n(p.amountPaid), p.status, p.reverseCharge, d(p.dueDate), p.notes]),
    ],
    'Purchase lines': [
      ['Bill no', 'Date', 'Item / description', 'HSN/SAC', 'Quantity', 'Unit', 'Rate', 'GST %', 'Taxable value', 'Line total'],
      ...purchases.flatMap((p) => p.lines.map((l) => [p.billNo, d(p.date), l.description, l.hsnCode, n(l.qty), l.unit, n(l.rate), n(l.gstRatePct), n(l.taxableValue), n(l.lineTotal)])),
    ],
    'Debit notes': [
      ['Number', 'Date', 'Supplier', 'Taxable value', 'CGST', 'SGST', 'IGST', 'Total', 'Applied', 'Reason'],
      ...debitNotes.map((c) => [c.number, d(c.date), c.party.name, n(c.subTotal), n(c.cgstAmt), n(c.sgstAmt), n(c.igstAmt), n(c.total), n(c.amountApplied), c.reason]),
    ],
    'Money in': [
      ['Date', 'Customer', 'Amount', 'Mode', 'Reference', 'Account', 'Cheque status'],
      ...receipts.map((p) => [d(p.date), p.party?.name ?? 'Walk-in customer', n(p.amount), p.mode, p.reference, p.account?.name ?? null, p.chequeStatus]),
    ],
    'Money out': [
      ['Date', 'Supplier', 'Amount', 'Mode', 'Reference', 'Account'],
      ...paid.map((p) => [d(p.date), p.party.name, n(p.amount), p.mode, p.reference, p.account?.name ?? null]),
    ],
    Expenses: [
      ['Date', 'Category', 'Amount', 'GST included', 'Mode', 'Account', 'Note'],
      ...expenses.map((e) => [d(e.date), e.category, n(e.amount), n(e.gstAmt), e.mode, e.account?.name ?? null, e.note]),
    ],
    Loans: [
      ['Number', 'Lender', 'Principal', 'Interest % a year', 'Disbursed', 'Maturity', 'EMI', 'Status'],
      ...loans.map((l) => [l.number, l.lenderName, n(l.principalAmt), n(l.interestRate), d(l.disbursalDate), d(l.maturityDate), n(l.emiAmt), l.status]),
    ],
    'Loan payments': [
      ['Date', 'Loan', 'Lender', 'Amount', 'Type', 'Mode', 'Note'],
      ...loanPayments.map((p) => [d(p.date), p.loan.number, p.loan.lenderName, n(p.amount), p.type, p.mode, p.note]),
    ],
    Accounts: [
      ['Account', 'Type', 'Balance when you started', 'Balance now'],
      ...accounts.map((a) => [a.name, a.type, n(a.openingBalance), n(balances.accounts.find((b) => b.id === a.id)?.balance)]),
    ],
    'Account transfers': [
      ['Date', 'From', 'To', 'Amount', 'Note'],
      ...transfers.map((t) => [d(t.date), t.fromAccount.name, t.toAccount.name, n(t.amount), t.note]),
    ],
    'Stock movements': [
      ['Date', 'Item', 'Quantity', 'Value', 'What happened', 'Document'],
      ...ledger.map((l) => [d(l.date), l.item.name, n(l.qtyDelta), n(l.valueDelta), l.reason, l.refType]),
    ],
  }

  const wb = XLSX.utils.book_new()
  const counts: Record<string, number> = {}
  for (const [name, rows] of Object.entries(sheets)) {
    const ws = XLSX.utils.aoa_to_sheet(rows)
    ws['!cols'] = rows[0].map((h) => ({ wch: Math.max(String(h).length + 2, 12) }))
    XLSX.utils.book_append_sheet(wb, ws, name)
    counts[name] = rows.length - 1
  }
  return { file: XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer, counts }
}
