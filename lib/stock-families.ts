/** Every refType a document family writes to the stock ledger: its live movements and the reversals of them. */
export const STOCK_FAMILIES = {
  invoice: ['INVOICE', 'INVOICE_EDITED', 'INVOICE_CANCELLED'],
  purchase: ['PURCHASE', 'PURCHASE_EDITED', 'PURCHASE_CANCELLED'],
  creditNote: ['CREDIT_NOTE', 'CREDIT_NOTE_EDITED', 'CREDIT_NOTE_CANCELLED'],
  debitNote: ['DEBIT_NOTE', 'DEBIT_NOTE_EDITED', 'DEBIT_NOTE_CANCELLED'],
} as const

/** Stock movements with any other refType (opening stock, corrections) belong to no document. */
export const FAMILY_REF_TYPES: string[] = Object.values(STOCK_FAMILIES).flatMap((f) => [...f])
