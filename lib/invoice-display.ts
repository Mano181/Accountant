export const PAYMENT_MODE_LABEL = {
  CASH: 'Cash',
  UPI: 'UPI',
  BANK: 'Bank transfer',
  CHEQUE: 'Cheque',
  OTHER: 'Other',
} as const

export const PARTY_TYPE_LABEL = {
  CUSTOMER: 'Customer',
  SUPPLIER: 'Supplier',
  BOTH: 'Both',
} as const

export const STOCK_REASON_LABEL = {
  OPENING: 'Opening stock',
  SALE: 'Sale',
  PURCHASE: 'Purchase',
  SALES_RETURN: 'Sales return',
  PURCHASE_RETURN: 'Purchase return',
  ADJUSTMENT: 'Adjustment',
} as const
