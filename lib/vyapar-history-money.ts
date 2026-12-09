import Decimal from 'decimal.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import { audit } from './audit'
import { money } from './gst'
import { postSource, rebuildLedger, verifyLedger } from './ledger'
import { moveStock } from './stock'
import { recalcCreditNote, recalcDebitNote, recalcInvoice, recalcPurchase } from './recalc'
import { planLinks, spreadAdvances, type LinkAlloc } from './vyapar-history-money-plan'
import type { HistoryIdMaps, HistoryProgress } from './vyapar-history'
import type { HistoryDoc, HistoryPayment, VyaparHistory } from './vyapar-history-read'

/**
 * The money half of a Vyapar history import, run after `importHistory` has written masters and documents:
 * payments with their allocations (Vyapar's links verbatim, then each party's leftover advances spread oldest-first),
 * the cash taken at the time of a sale or purchase, credit and debit note applications, expenses, loans, cash
 * adjustments and the stock revaluation. Every row is recorded in `VyaparImportMap` in the transaction that wrote it,
 * so an interrupted run resumes by skipping what the map holds (the advance spread needs no marker: once it has run,
 * payments or documents have nothing left, so a repeat writes nothing). Nothing here touches stock except through
 * `moveStock` and nothing touches the ledger except through `postSource`.
 */

type Tx = Prisma.TransactionClient

export interface HistoryMoneyOptions {
  userId?: string | null
  onProgress?: (p: HistoryProgress) => void | Promise<void>
  /** Owner decision 1: spread each party's unused advances over its open documents, oldest first. Default true. */
  spreadAdvances?: boolean
  /** Owner decision 3: one value-only stock correction per item so closing stock equals Vyapar's. Default true. */
  matchVyaparStockValue?: boolean
}

export interface HistoryMoneyResult {
  created: Record<string, number>
  alreadyThere: number
  /** Counts by code of anything not written as Vyapar has it. */
  issues: Record<string, number>
  /** Rupee totals behind some issue codes. */
  issueAmounts: Record<string, string>
}

const D0 = new Decimal(0)
const utc = (s: string) => new Date(`${s}T00:00:00Z`)
const TX_OPTIONS = { timeout: 600_000, maxWait: 30_000 }
const byDate = <T extends { date: string; txnId: number }>(a: T, b: T) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.txnId - b.txnId)

/** Loan transaction types (spec section 7; 41 and 42 are inferred). */
const LOAN_TAKEN = 40, LOAN_FEE = 41, LOAN_INCREASE = 42, LOAN_EMI = 43
/** Cash adjustment types (inferred): 19 adds money, 20 takes it out. */
const CASH_ADD = 19, CASH_REDUCE = 20

export async function importHistoryMoney(
  db: PrismaClient,
  businessId: string,
  model: VyaparHistory,
  maps: HistoryIdMaps,
  options: HistoryMoneyOptions = {},
): Promise<HistoryMoneyResult> {
  const spread = options.spreadAdvances ?? true
  const revalue = options.matchVyaparStockValue ?? true
  const cashId = maps.cashAccountId
  if (!cashId) throw new Error('The documents step has to run first.')

  const existing = new Map((await db.vyaparImportMap.findMany({ where: { businessId }, select: { kind: true, vyaparId: true, appId: true } })).map((m) => [`${m.kind}:${m.vyaparId}`, m.appId]))
  const created: Record<string, number> = {}
  const issues: Record<string, number> = {}
  const issueAmounts: Record<string, string> = {}
  let alreadyThere = 0
  const bump = (k: string, by = 1) => { created[k] = (created[k] ?? 0) + by }
  const note = (c: string, by = 1) => { issues[c] = (issues[c] ?? 0) + by }
  const has = (kind: string, id: number | string) => existing.has(`${kind}:${id}`)
  const remember = async (tx: Tx, kind: string, vyaparId: number | string, appId: string) => {
    await tx.vyaparImportMap.create({ data: { businessId, kind, vyaparId: String(vyaparId), appId } })
    existing.set(`${kind}:${vyaparId}`, appId)
  }
  const progress = async (phase: HistoryProgress['phase'], done: number, total: number) => { await options.onProgress?.({ phase, done, total }) }
  const chunked = async <T>(rows: T[], size: number, phase: HistoryProgress['phase'], run: (tx: Tx, rows: T[]) => Promise<void>) => {
    for (let i = 0; i < rows.length; i += size) {
      await db.$transaction((tx) => run(tx, rows.slice(i, i + size)), TX_OPTIONS)
      await progress(phase, Math.min(i + size, rows.length), rows.length)
    }
  }

  const plan = planLinks(model)
  for (const [k, v] of Object.entries(plan.issues)) note(k, v)
  if (plan.netting.count > 0) {
    note('nettingLinkNotImported', plan.netting.count)
    issueAmounts.nettingLinkNotImported = plan.netting.amount.toFixed(2)
  }
  const groupAllocs = (rows: LinkAlloc[]) => {
    const out = new Map<number, Map<number, Decimal>>()
    for (const r of rows) {
      const per = out.get(r.sourceTxn) ?? new Map<number, Decimal>()
      per.set(r.docTxn, (per.get(r.docTxn) ?? D0).plus(r.amount))
      out.set(r.sourceTxn, per)
    }
    return out
  }
  const payLinks = groupAllocs(plan.paymentAllocs)
  const noteLinks = groupAllocs(plan.noteAllocs)

  const partyOf = (id: number | null) => (id === null ? null : maps.parties.get(id) ?? null)
  const payRef = (p: HistoryPayment) => [p.reference, p.description].filter(Boolean).join(' ').slice(0, 120) || null
  const payNote = (p: HistoryPayment) => (p.number ? `Vyapar ${p.number}` : null)

  // ---------- 1. customer payments, with the allocations Vyapar's links give ----------
  const paymentsIn = [...model.paymentsIn].sort(byDate).filter((p) => money(p.amount).greaterThan(0))
  await chunked(paymentsIn, 80, 'payments', async (tx, rows) => {
    for (const p of rows) {
      if (has('PAYMENT', p.txnId)) { alreadyThere++; continue }
      const partyId = partyOf(p.partyId)
      if (p.partyId !== null && !partyId) note('paymentPartyNotImported')
      const payment = await tx.payment.create({
        data: { businessId, partyId, date: utc(p.date), amount: money(p.amount).toFixed(2), mode: 'CASH', accountId: cashId, reference: payRef(p), notes: payNote(p) },
      })
      const touched: string[] = []
      for (const [docTxn, amount] of payLinks.get(p.txnId) ?? []) {
        const invoiceId = maps.invoices.get(docTxn)
        if (!invoiceId) { note('linkTargetMissing'); continue }
        await tx.paymentAllocation.create({ data: { paymentId: payment.id, invoiceId, amount: amount.toFixed(2) } })
        touched.push(invoiceId)
        bump('allocations')
      }
      for (const id of touched) await recalcInvoice(tx, id)
      await postSource(tx, businessId, 'PAYMENT', payment.id)
      await remember(tx, 'PAYMENT', p.txnId, payment.id)
      bump('payments')
    }
  })

  // ---------- 2. cash taken at the time of a sale: its own payment, dated the sale, settling that invoice ----------
  const cashSales = [...model.sales].sort(byDate).filter((d) => money(d.cash).greaterThan(0) && maps.invoices.has(d.txnId))
  await chunked(cashSales, 80, 'payments', async (tx, rows) => {
    for (const d of rows) {
      if (has('CASHSALE', d.txnId)) { alreadyThere++; continue }
      const invoiceId = maps.invoices.get(d.txnId)!
      const cash = money(d.cash)
      const alloc = Decimal.min(cash, money(d.total))
      if (cash.greaterThan(alloc)) note('cashAtSaleExceedsTotal')
      const payment = await tx.payment.create({
        data: {
          businessId, partyId: partyOf(d.partyId), date: utc(d.date), amount: cash.toFixed(2), mode: 'CASH', accountId: cashId,
          reference: d.paymentReference || null, notes: `Received at sale${d.number ? ` ${d.number}` : ''}`,
        },
      })
      await tx.paymentAllocation.create({ data: { paymentId: payment.id, invoiceId, amount: alloc.toFixed(2) } })
      await recalcInvoice(tx, invoiceId)
      await postSource(tx, businessId, 'PAYMENT', payment.id)
      await remember(tx, 'CASHSALE', d.txnId, payment.id)
      bump('paymentsAtSale')
    }
  })

  // ---------- 3. supplier payments and cash paid at the time of a purchase ----------
  const paymentsOut = [...model.paymentsOut].sort(byDate).filter((p) => money(p.amount).greaterThan(0))
  await chunked(paymentsOut, 80, 'payments', async (tx, rows) => {
    for (const p of rows) {
      if (has('PPAYMENT', p.txnId)) { alreadyThere++; continue }
      const partyId = partyOf(p.partyId)
      if (!partyId) { note('purchasePaymentWithoutParty'); continue }
      const payment = await tx.purchasePayment.create({
        data: { businessId, partyId, date: utc(p.date), amount: money(p.amount).toFixed(2), mode: 'CASH', accountId: cashId, reference: payRef(p), notes: payNote(p) },
      })
      const touched: string[] = []
      for (const [docTxn, amount] of payLinks.get(p.txnId) ?? []) {
        const purchaseId = maps.purchases.get(docTxn)
        if (!purchaseId) { note('linkTargetMissing'); continue }
        await tx.purchasePaymentAllocation.create({ data: { paymentId: payment.id, purchaseId, amount: amount.toFixed(2) } })
        touched.push(purchaseId)
        bump('allocations')
      }
      for (const id of touched) await recalcPurchase(tx, id)
      await postSource(tx, businessId, 'PURCHASE_PAYMENT', payment.id)
      await remember(tx, 'PPAYMENT', p.txnId, payment.id)
      bump('purchasePayments')
    }
  })
  const cashPurchases = [...model.purchases].sort(byDate).filter((d) => money(d.cash).greaterThan(0) && maps.purchases.has(d.txnId))
  await chunked(cashPurchases, 80, 'payments', async (tx, rows) => {
    for (const d of rows) {
      if (has('CASHPURCHASE', d.txnId)) { alreadyThere++; continue }
      const purchaseId = maps.purchases.get(d.txnId)!
      const partyId = partyOf(d.partyId)
      if (!partyId) continue
      const cash = money(d.cash)
      const alloc = Decimal.min(cash, money(d.total))
      if (cash.greaterThan(alloc)) note('cashAtPurchaseExceedsTotal')
      const payment = await tx.purchasePayment.create({
        data: {
          businessId, partyId, date: utc(d.date), amount: cash.toFixed(2), mode: 'CASH', accountId: cashId,
          reference: d.paymentReference || null, notes: `Paid at purchase${d.number ? ` ${d.number}` : ''}`,
        },
      })
      await tx.purchasePaymentAllocation.create({ data: { paymentId: payment.id, purchaseId, amount: alloc.toFixed(2) } })
      await recalcPurchase(tx, purchaseId)
      await postSource(tx, businessId, 'PURCHASE_PAYMENT', payment.id)
      await remember(tx, 'CASHPURCHASE', d.txnId, payment.id)
      bump('paymentsAtPurchase')
    }
  })

  // ---------- 4. credit and debit note applications from the links ----------
  const notes: { kind: 'CREDIT' | 'DEBIT'; doc: HistoryDoc }[] = [
    ...model.creditNotes.map((doc) => ({ kind: 'CREDIT' as const, doc })), ...model.debitNotes.map((doc) => ({ kind: 'DEBIT' as const, doc })),
  ].filter((n) => noteLinks.has(n.doc.txnId))
  await chunked(notes, 60, 'notes', async (tx, rows) => {
    for (const { kind, doc } of rows) {
      const mapKind = kind === 'CREDIT' ? 'CNAPPLY' : 'DNAPPLY'
      if (has(mapKind, doc.txnId)) { alreadyThere++; continue }
      const noteId = (kind === 'CREDIT' ? maps.creditNotes : maps.debitNotes).get(doc.txnId)
      if (!noteId) continue
      for (const [docTxn, amount] of noteLinks.get(doc.txnId)!) {
        if (kind === 'CREDIT') {
          const invoiceId = maps.invoices.get(docTxn)
          if (!invoiceId) { note('linkTargetMissing'); continue }
          await tx.creditNoteAllocation.create({ data: { creditNoteId: noteId, invoiceId, amount: amount.toFixed(2) } })
          await recalcInvoice(tx, invoiceId)
        } else {
          const purchaseId = maps.purchases.get(docTxn)
          if (!purchaseId) { note('linkTargetMissing'); continue }
          await tx.debitNoteAllocation.create({ data: { debitNoteId: noteId, purchaseId, amount: amount.toFixed(2) } })
          await recalcPurchase(tx, purchaseId)
        }
        bump('noteApplications')
      }
      if (kind === 'CREDIT') await recalcCreditNote(tx, noteId)
      else await recalcDebitNote(tx, noteId)
      await remember(tx, mapKind, doc.txnId, noteId)
    }
  })

  // ---------- 5. owner decision 1: spread each party's unused advances oldest-first over its open documents ----------
  if (spread) {
    const txnOf = (kind: string) => new Map([...existing].filter(([k]) => k.startsWith(`${kind}:`)).map(([k, appId]) => [appId, Number(k.split(':')[1])]))
    const paymentTxn = txnOf('PAYMENT'), ppTxn = txnOf('PPAYMENT')
    const invoiceTxn = new Map([...maps.invoices].map(([t, id]) => [id, t])), purchaseTxn = new Map([...maps.purchases].map(([t, id]) => [id, t]))
    const dateOf = (m: Map<string, number>, docs: HistoryDoc[]) => {
      const d = new Map(docs.map((x) => [x.txnId, x.date]))
      return (appId: string) => d.get(m.get(appId) ?? -1) ?? ''
    }
    const saleDate = dateOf(invoiceTxn, model.sales), purchaseDate = dateOf(purchaseTxn, model.purchases)
    const payDateIn = new Map(model.paymentsIn.map((p) => [p.txnId, p.date])), payDateOut = new Map(model.paymentsOut.map((p) => [p.txnId, p.date]))

    const customers = [...new Set(paymentsIn.map((p) => partyOf(p.partyId)).filter((x): x is string => x !== null))]
    await chunked(customers, 25, 'advances', async (tx, partyIds) => {
      for (const partyId of partyIds) {
        const pays = await tx.payment.findMany({ where: { businessId, partyId, writeOff: false }, select: { id: true, amount: true, allocations: { select: { invoiceId: true, amount: true } } } })
        const free = pays.map((p) => {
          const txn = paymentTxn.get(p.id) ?? -1
          const used = p.allocations.reduce((t, a) => t.plus(a.amount.toString()), D0)
          return { id: p.id, txn, date: payDateIn.get(txn) ?? '', free: Decimal.max(D0, money(p.amount.toString()).minus(used).minus(plan.reservedPayment.get(txn) ?? D0)) }
        }).filter((p) => p.free.greaterThan(0)).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.txn - b.txn))
        if (free.length === 0) continue
        const open = (await tx.invoice.findMany({ where: { businessId, partyId, status: { in: ['UNPAID', 'PARTIAL'] } }, select: { id: true, total: true, amountPaid: true } }))
          .map((i) => ({ id: i.id, date: saleDate(i.id), txn: invoiceTxn.get(i.id) ?? 0, due: money(i.total.toString()).minus(money(i.amountPaid.toString())) }))
          .filter((i) => i.due.greaterThan(0)).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.txn - b.txn))
        const r = spreadAdvances(free, open)
        const touched = new Set<string>()
        for (const a of r.allocations) {
          const prior = pays.find((p) => p.id === a.paymentId)!.allocations.find((x) => x.invoiceId === a.docId)
          if (prior) await tx.paymentAllocation.update({ where: { paymentId_invoiceId: { paymentId: a.paymentId, invoiceId: a.docId } }, data: { amount: money(prior.amount.toString()).plus(a.amount).toFixed(2) } })
          else await tx.paymentAllocation.create({ data: { paymentId: a.paymentId, invoiceId: a.docId, amount: a.amount.toFixed(2) } })
          touched.add(a.docId)
          bump('advanceAllocations')
        }
        for (const id of touched) await recalcInvoice(tx, id)
      }
    })

    const suppliers = [...new Set(paymentsOut.map((p) => partyOf(p.partyId)).filter((x): x is string => x !== null))]
    await chunked(suppliers, 25, 'advances', async (tx, partyIds) => {
      for (const partyId of partyIds) {
        const pays = await tx.purchasePayment.findMany({ where: { businessId, partyId }, select: { id: true, amount: true, discount: true, allocations: { select: { purchaseId: true, amount: true } } } })
        const free = pays.map((p) => {
          const txn = ppTxn.get(p.id) ?? -1
          const used = p.allocations.reduce((t, a) => t.plus(a.amount.toString()), D0)
          return { id: p.id, txn, date: payDateOut.get(txn) ?? '', free: Decimal.max(D0, money(p.amount.toString()).plus(p.discount.toString()).minus(used).minus(plan.reservedPayment.get(txn) ?? D0)) }
        }).filter((p) => p.free.greaterThan(0)).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.txn - b.txn))
        if (free.length === 0) continue
        const open = (await tx.purchase.findMany({ where: { businessId, partyId, status: { in: ['UNPAID', 'PARTIAL'] } }, select: { id: true, total: true, amountPaid: true } }))
          .map((i) => ({ id: i.id, date: purchaseDate(i.id), txn: purchaseTxn.get(i.id) ?? 0, due: money(i.total.toString()).minus(money(i.amountPaid.toString())) }))
          .filter((i) => i.due.greaterThan(0)).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.txn - b.txn))
        const r = spreadAdvances(free, open)
        const touched = new Set<string>()
        for (const a of r.allocations) {
          const prior = pays.find((p) => p.id === a.paymentId)!.allocations.find((x) => x.purchaseId === a.docId)
          if (prior) await tx.purchasePaymentAllocation.update({ where: { paymentId_purchaseId: { paymentId: a.paymentId, purchaseId: a.docId } }, data: { amount: money(prior.amount.toString()).plus(a.amount).toFixed(2) } })
          else await tx.purchasePaymentAllocation.create({ data: { paymentId: a.paymentId, purchaseId: a.docId, amount: a.amount.toFixed(2) } })
          touched.add(a.docId)
          bump('advanceAllocations')
        }
        for (const id of touched) await recalcPurchase(tx, id)
      }
    })
  }

  // ---------- 6. expenses ----------
  await chunked([...model.expenses].sort(byDate), 100, 'expenses', async (tx, rows) => {
    for (const e of rows) {
      if (has('EXPENSE', e.txnId)) { alreadyThere++; continue }
      const amount = money(e.total)
      if (amount.lessThanOrEqualTo(0)) { note('zeroExpense'); continue }
      const expense = await tx.expense.create({
        data: {
          businessId, date: utc(e.date), category: (e.categoryName || 'Other').slice(0, 60), amount: amount.toFixed(2), gstAmt: '0', mode: 'CASH', accountId: cashId,
          note: (e.description || e.lines.map((l) => l.itemName).filter(Boolean).join(', ')).slice(0, 300) || null,
        },
      })
      await postSource(tx, businessId, 'EXPENSE', expense.id)
      await remember(tx, 'EXPENSE', e.txnId, expense.id)
      bump('expenses')
    }
  })

  // ---------- 7. loans: each account is a Loan at its opening; EMIs are principal and interest payments; the fee is an expense ----------
  const nextLoanNumber = async (tx: Tx) => {
    const biz = await tx.business.update({ where: { id: businessId }, data: { nextLoanNo: { increment: 1 } }, select: { nextLoanNo: true, loanPrefix: true } })
    return `${biz.loanPrefix}${biz.nextLoanNo - 1}`
  }
  const addMonths = (s: string, months: number) => {
    const d = utc(s)
    d.setUTCMonth(d.getUTCMonth() + months)
    return d
  }
  const loanTxns = [...model.loanTxns].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id))
  const firstDate = model.backupRange?.from ?? '2026-04-01'
  await chunked(model.loanAccounts, 10, 'loans', async (tx, rows) => {
    for (const acc of rows) {
      if (has('LOAN', acc.id)) { alreadyThere++; continue }
      const taken = loanTxns.filter((t) => t.accountId === acc.id && t.type === LOAN_TAKEN)
      const principal = money(acc.opening).greaterThan(0) ? money(acc.opening) : taken.reduce((t, x) => t.plus(x.principal), D0)
      if (principal.lessThanOrEqualTo(0)) { note('loanWithoutPrincipal'); continue }
      const date = acc.openingDate ?? taken[0]?.date ?? firstDate
      const loan = await tx.loan.create({
        data: {
          businessId, number: await nextLoanNumber(tx), lenderName: (acc.lender || acc.name || 'Lender').slice(0, 100), principalAmt: principal.toFixed(2),
          interestRate: Decimal.min(new Decimal(acc.interestRate || 0), 999.99).toFixed(2), disbursalDate: utc(date),
          maturityDate: acc.termMonths > 0 ? addMonths(date, acc.termMonths) : null, accountId: cashId, notes: 'Imported from Vyapar',
        },
      })
      await postSource(tx, businessId, 'LOAN', loan.id)
      await remember(tx, 'LOAN', acc.id, loan.id)
      bump('loans')
    }
  })
  await chunked(loanTxns, 25, 'loans', async (tx, rows) => {
    for (const t of rows) {
      if (has('LOANTXN', t.id)) { alreadyThere++; continue }
      const loanId = existing.get(`LOAN:${t.accountId}`)
      const principal = money(t.principal), interest = money(t.interest)
      if (t.type === LOAN_TAKEN) {
        // The disbursal is the account's opening principal, already a Loan
        const acc = model.loanAccounts.find((a) => a.id === t.accountId)
        if (!loanId || !acc || !money(acc.opening).equals(principal.plus(interest))) note('loanTakenUnmatched')
        await remember(tx, 'LOANTXN', t.id, loanId ?? 'none')
      } else if (!loanId) {
        note('loanTxnWithoutAccount')
        continue
      } else if (t.type === LOAN_EMI) {
        const parts: { type: 'PRINCIPAL' | 'INTEREST'; amount: Decimal }[] = [{ type: 'PRINCIPAL', amount: principal }, { type: 'INTEREST', amount: interest }]
        let first = ''
        for (const part of parts.filter((x) => x.amount.greaterThan(0))) {
          const p = await tx.loanPayment.create({
            data: { loanId, date: utc(t.date), amount: part.amount.toFixed(2), type: part.type, mode: 'CASH', accountId: cashId, note: t.description || 'EMI (Vyapar)' },
          })
          await postSource(tx, businessId, 'LOAN_PAYMENT', p.id)
          first ||= p.id
          bump('loanPayments')
        }
        await remember(tx, 'LOANTXN', t.id, first || loanId)
      } else if (t.type === LOAN_FEE) {
        const amount = principal.plus(interest)
        const fee = await tx.expense.create({
          data: { businessId, date: utc(t.date), category: 'Loan processing fee', amount: amount.toFixed(2), gstAmt: '0', mode: 'CASH', accountId: cashId, note: t.description || 'Loan processing fee (Vyapar)' },
        })
        await postSource(tx, businessId, 'EXPENSE', fee.id)
        await remember(tx, 'LOANTXN', t.id, fee.id)
        note('loanFeeInferred')
        bump('loanFees')
      } else if (t.type === LOAN_INCREASE) {
        // An increase on an existing loan: its own Loan, so the disbursal is dated when the money came in
        const base = await tx.loan.findFirstOrThrow({ where: { id: loanId, businessId } })
        const top = await tx.loan.create({
          data: {
            businessId, number: await nextLoanNumber(tx), lenderName: base.lenderName, principalAmt: principal.plus(interest).toFixed(2), interestRate: base.interestRate.toString(),
            disbursalDate: utc(t.date), accountId: cashId, notes: `Increase on ${base.number} (Vyapar)`,
          },
        })
        await postSource(tx, businessId, 'LOAN', top.id)
        await remember(tx, 'LOANTXN', t.id, top.id)
        note('loanIncreaseInferred')
        bump('loanIncreases')
      } else {
        note('loanTxnUnknown')
      }
    }
  })
  // A loan paid back in full is closed
  {
    const loans = await db.loan.findMany({ where: { businessId, status: 'ACTIVE' }, select: { id: true, principalAmt: true, payments: { select: { amount: true, type: true } } } })
    for (const l of loans) {
      const paid = l.payments.filter((p) => p.type !== 'INTEREST').reduce((t, p) => t.plus(p.amount.toString()), D0)
      if (paid.greaterThanOrEqualTo(l.principalAmt.toString())) await db.loan.updateMany({ where: { id: l.id, businessId }, data: { status: 'CLOSED' } })
    }
  }

  // ---------- 8. cash adjustments as capital introduced (19) and drawings (20) ----------
  await chunked(model.cashAdjustments, 25, 'adjustments', async (tx, rows) => {
    for (const a of rows) {
      if (has('CASHADJ', a.id)) { alreadyThere++; continue }
      const amount = money(a.amount)
      if ((a.type !== CASH_ADD && a.type !== CASH_REDUCE) || amount.lessThanOrEqualTo(0)) { note('cashAdjustmentUnknown'); continue }
      const v = await tx.voucher.create({
        data: {
          businessId, kind: a.type === CASH_ADD ? 'CAPITAL_IN' : 'DRAWINGS', date: utc(a.date), amount: amount.toFixed(2), accountId: cashId,
          narration: a.description || (a.type === CASH_ADD ? 'Cash added (Vyapar adjustment)' : 'Cash reduced (Vyapar adjustment)'),
        },
      })
      await postSource(tx, businessId, 'VOUCHER', v.id)
      await remember(tx, 'CASHADJ', a.id, v.id)
      note('cashAdjustmentInferred')
      bump('cashAdjustments')
    }
  })

  // ---------- 9. owner decision 3: one value-only correction per item so closing stock equals Vyapar's ----------
  if (revalue) {
    const when = utc(model.backupRange?.to ?? firstDate)
    const items = model.items.filter((i) => maps.items.has(i.itemId))
    await chunked(items, 100, 'revaluation', async (tx, rows) => {
      for (const it of rows) {
        if (has('REVAL', it.itemId)) { alreadyThere++; continue }
        const itemId = maps.items.get(it.itemId)!
        const cur = await tx.item.findFirstOrThrow({ where: { id: itemId, businessId }, select: { stockQty: true, stockValue: true } })
        const target = new Decimal(it.fileValue).toDecimalPlaces(4)
        const delta = target.minus(cur.stockValue.toString())
        const qty = new Decimal(cur.stockQty.toString())
        if (qty.lessThanOrEqualTo(0) && !target.isZero()) note('revalNonPositiveQtyValue')
        if (qty.greaterThan(0) && target.isZero()) note('revalPositiveQtyZeroValue')
        // Only items actually in stock are matched to Vyapar. An item sold below zero carries the app's provisional
        // cost for the missing units, which its next purchase settles; forcing it to Vyapar's 0 would leave that
        // value stranded on the item once the purchase is entered.
        if (qty.lessThanOrEqualTo(0)) continue
        if (delta.abs().lessThan(0.00005)) continue
        // Quantity unchanged; moveStock books the value against "Stock gains and losses" and recomputes the average cost
        await moveStock(tx, { businessId, itemId, qtyDelta: 0, value: delta, date: when, reason: 'ADJUSTMENT', refType: 'STOCK_REVALUATION', refId: `vyapar-reval:${it.itemId}` })
        await remember(tx, 'REVAL', it.itemId, itemId)
        bump('revaluations')
      }
    })
  }

  // ---------- 10. every flow posted itself; confirm, and rebuild only if something is missing or stale ----------
  await progress('ledger', 0, 1)
  let problems = await verifyLedger(businessId, db)
  if (problems.length > 0) {
    await rebuildLedger(businessId)
    note('ledgerRebuilt')
    problems = await verifyLedger(businessId, db)
    if (problems.length > 0) note('ledgerProblems', problems.length)
  }
  await progress('ledger', 1, 1)

  const counts = Object.entries(created).map(([k, v]) => `${k} ${v}`).join(', ')
  await audit({
    businessId, userId: options.userId, action: 'vyapar.history.money', entity: 'Business', entityId: businessId,
    summary: `Vyapar history import (payments, expenses, loans, adjustments): ${counts || 'nothing new'}`,
  })

  return { created, alreadyThere, issues, issueAmounts }
}
