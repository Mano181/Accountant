import type { CheckReport, CheckRow } from './vyapar-history-check'

/** What the Vyapar import screens show about issues and reconciliation rows. Pure and free of the database, so client components can import it. */

export interface IssueInfo { title: string; text: string; /** Worth confirming with the CA or against Vyapar. */ confirm?: boolean }

export const ISSUE_INFO: Record<string, IssueInfo> = {
  roundOffOver5: { title: 'Round-off over ₹5', text: 'Vyapar\'s stored total differs from the sum of its lines and tax by more than ₹5. The total is kept exactly as Vyapar has it and the difference is stored as round-off.', confirm: true },
  roundOffOver1: { title: 'Round-off over ₹1', text: 'Vyapar\'s stored total differs from the sum of its lines and tax by more than ₹1. The total matches Vyapar; the difference is stored as round-off.' },
  docTaxRateDerived: { title: 'Invoice-level GST with no rate', text: 'Tax entered on the whole bill with no rate; the rate was worked out from the amount and applied to every line.' },
  docTaxAndLineTax: { title: 'GST on lines and on the whole bill', text: 'These bills have tax on some lines and tax on the whole bill. Both are kept; the bill-level rate is copied onto lines that had no tax of their own.' },
  extraChargeTaxed: { title: 'Taxed extra charge', text: 'Shipping, packing or another charge with GST on it. It becomes its own line with that tax.' },
  amountOnly: { title: 'Amount-only documents', text: 'Returns or bills with an amount but no items. Each is one line for the whole amount, so no stock moves for it.' },
  lineItemNotImported: { title: 'Lines for items that were not imported', text: 'The line keeps its description and amounts as free text (services, for example).' },
  placeOfSupplyUnknown: { title: 'Unrecognised place of supply', text: 'The state on these documents could not be matched; your business state is used.' },
  mixedGstIgst: { title: 'Bills mixing GST and IGST', text: 'A bill with both kinds of tax cannot be represented; it is stored as inter-state (IGST) if any line was IGST. The total is unchanged.', confirm: true },
  taxCodeDiffersFromPlace: { title: 'Tax type differs from place of supply', text: 'The tax Vyapar charged (GST or IGST) does not match the customer\'s state. The tax Vyapar charged is kept.' },
  lineTotalUsed: { title: 'Lines whose discount was not stored', text: 'Vyapar charged less than the line\'s price and discount say. The line\'s own total is used, so the discount and GST match what the bill charged.' },
  lineDiscountInRate: { title: 'Line discounts on purchases and returns', text: 'The app has no discount field there, so the line shows the net rate. Amounts are exact.' },
  duplicateNumber: { title: 'Duplicate numbers', text: 'Two documents had the same number; the later one is numbered VYP-<id>.' },
  partyWarning: { title: 'Party details left out', text: 'A phone, email or GSTIN in the backup was not valid and was left out.' },
  partyNotImported: { title: 'Documents for parties not imported', text: 'These documents have no party in the app.', confirm: true },
  purchaseWithoutParty: { title: 'Purchases without a supplier', text: 'Not imported: the app needs a supplier on every purchase.', confirm: true },
  noteWithoutParty: { title: 'Credit or debit notes without a party', text: 'Not imported: the app needs a party on every note.', confirm: true },
  docWithoutParty: { title: 'Estimates, orders or challans without a party', text: 'Not imported: the app needs a party on these.', confirm: true },
  nettingLinkNotImported: { title: 'Sale-to-purchase netting links', text: 'Vyapar let one payment settle a sale against a purchase of the same party. The app cannot represent that, so both documents stay open; the party\'s net balance is unaffected.', confirm: true },
  linkClipped: { title: 'Payment links reduced to what was due', text: 'A link was for more than the document\'s balance; the excess stays as an advance.' },
  linkTargetMissing: { title: 'Payment links to missing documents', text: 'The document a payment was linked to was not imported; the money stays as an advance.' },
  linkOtherParty: { title: 'Links between different parties', text: 'Not imported; the money stays as an advance.' },
  linkToCancelled: { title: 'Links to cancelled sales', text: 'Not imported; the money stays as an advance.' },
  linkUnknown: { title: 'Links of an unknown kind', text: 'Not imported.' },
  cashAtSaleExceedsTotal: { title: 'Cash taken above the sale total', text: 'The excess is kept as an advance.' },
  cashAtPurchaseExceedsTotal: { title: 'Cash paid above the purchase total', text: 'The excess is kept as an advance.' },
  loanFeeInferred: { title: 'Loan fees (type inferred)', text: 'Vyapar loan entries of type 41 are treated as processing fees and booked as an expense. Confirm with your CA.', confirm: true },
  loanIncreaseInferred: { title: 'Loan increases (type inferred)', text: 'Vyapar loan entries of type 42 are treated as extra money borrowed and booked as a new loan. Confirm with your CA.', confirm: true },
  cashAdjustmentInferred: { title: 'Cash adjustments (type inferred)', text: 'Vyapar cash adjustments are booked as capital introduced (add) or drawings (reduce). Confirm with your CA.', confirm: true },
  cashAdjustmentUnknown: { title: 'Cash adjustments not imported', text: 'Of an unknown kind or with no amount.', confirm: true },
  loanTakenUnmatched: { title: 'Loan disbursal differs from its opening', text: 'The loan is created from the account\'s opening amount.' },
  loanTxnWithoutAccount: { title: 'Loan entries without a loan account', text: 'Not imported.', confirm: true },
  loanTxnUnknown: { title: 'Loan entries of an unknown kind', text: 'Not imported.', confirm: true },
  loanWithoutPrincipal: { title: 'Loans with no amount', text: 'Not imported.' },
  zeroExpense: { title: 'Expenses with no amount', text: 'Not imported.' },
  paymentPartyNotImported: { title: 'Payments from parties not imported', text: 'Kept as payments with no party.' },
  purchasePaymentWithoutParty: { title: 'Supplier payments without a supplier', text: 'Not imported.', confirm: true },
  revalNonPositiveQtyValue: { title: 'Value on an item with no stock', text: 'Vyapar shows a value for an item whose quantity is zero or negative; it is matched anyway.' },
  revalPositiveQtyZeroValue: { title: 'Stock with no value', text: 'Vyapar shows stock with zero value for these items.' },
  ledgerRebuilt: { title: 'Ledger rebuilt', text: 'A missing ledger entry was posted at the end.' },
  ledgerProblems: { title: 'Ledger problems', text: 'Some entries could not be reconciled; see Books integrity below.', confirm: true },
}

// ---------- the reconciliation, grouped for the screen ----------

export const AREAS = ['Parties', 'Stock', 'Sales', 'Purchases', 'Payments', 'Expenses & loans', 'GST', 'Cash', 'Books integrity'] as const
export type Area = (typeof AREAS)[number]

export function areaOf(key: string): Area {
  if (/^(parties|receivable|payable)\b/.test(key)) return 'Parties'
  if (key.startsWith('stock.')) return 'Stock'
  if (/^docs\.(purchases|debitNotes)\./.test(key) || key.startsWith('months.purchases') || key.startsWith('status.purchases')) return 'Purchases'
  if (key.startsWith('docs.') || key.startsWith('months.') || key.startsWith('status.sales')) return 'Sales'
  if (key.startsWith('payments.') || key.startsWith('advances.') || key.startsWith('netting.')) return 'Payments'
  if (key.startsWith('expenses.') || key.startsWith('loans.')) return 'Expenses & loans'
  if (key.startsWith('gst.')) return 'GST'
  if (key.startsWith('cash.')) return 'Cash'
  return 'Books integrity'
}

export const groupReport = (rows: CheckRow[]) => AREAS.map((area) => ({ area, rows: rows.filter((r) => areaOf(r.key) === area) })).filter((g) => g.rows.length > 0)

/** Rows for the mismatch download: every DIFF row, and under it the parties or items behind it. Amounts are plain numbers. */
export function mismatchRows(report: CheckReport): string[][] {
  const out: string[][] = []
  for (const r of report.rows.filter((x) => x.status === 'DIFF')) {
    out.push([areaOf(r.key), r.label, '', r.expected ?? '', r.actual ?? '', r.diff ?? '', r.note ?? ''])
    for (const d of r.details ?? []) out.push([areaOf(r.key), r.label, d.label, d.expected, d.actual, d.diff, ''])
  }
  return out
}
export const MISMATCH_HEADER = ['Area', 'Check', 'Party or item', 'Vyapar', 'This app', 'Difference', 'Note']
