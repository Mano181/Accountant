'use client'

import { useEffect } from 'react'
import { useSearchParams, useRouter, usePathname } from 'next/navigation'
import { toast } from 'sonner'

const MESSAGES: Record<string, string> = {
  'invoice-created': 'Invoice created.',
  'invoice-updated': 'Invoice updated.',
  'invoice-cancelled': 'Invoice cancelled.',
  'purchase-created': 'Purchase recorded.',
  'purchase-updated': 'Purchase updated.',
  'purchase-cancelled': 'Purchase cancelled.',
  'expense-saved': 'Expense saved.',
  'payment-saved': 'Payment recorded.',
  'payment-updated': 'Payment updated.',
  'payments-moved': 'Payments moved.',
  'expense-deleted': 'Expense deleted.',
  'voucher-saved': 'Entry saved.',
  'order-created': 'Order created.',
  'order-cancelled': 'Order cancelled.',
  'order-reopened': 'Order reopened.',
  'order-deleted': 'Order deleted.',
  'asset-saved': 'Asset added.',
  'asset-deleted': 'Asset deleted.',
  'depreciation-posted': 'Depreciation posted.',
  'depreciation-none': 'Nothing to depreciate for that year.',
  'voucher-deleted': 'Entry deleted.',
  'estimate-created': 'Estimate created.',
  'challan-created': 'Delivery challan created.',
  'estimate-updated': 'Estimate updated.',
  'estimate-cancelled': 'Estimate cancelled.',
  'credit-note-created': 'Credit note created.',
  'debit-note-created': 'Debit note created.',
  'loan-created': 'Loan recorded.',
  'loan-payment-recorded': 'Loan payment recorded.',
  'party-deleted': 'Party deleted.',
  'item-deleted': 'Item deleted.',
  'units-saved': 'Units saved.',
  'invoices-marked-paid': 'Selected invoices marked as paid.',
  'purchases-marked-paid': 'Selected bills marked as paid.',
  'category-set': 'Category updated.',
  'category-renamed': 'Category renamed.',
  'category-merged': 'Categories merged.',
  'category-deleted': 'Category deleted.',
  'staff-reset': 'Password reset. They must change it when they sign in.',
  'staff-removed': 'Staff member removed.',
  'opening-saved': 'Opening balance saved.',
  'valuation-saved': 'Stock valuation saved.',
  'issued-cheque-cleared': 'Cheque cleared. It has now left your bank account.',
  'cheque-deposited': 'Cheque marked as deposited.',
  'cheque-cleared': 'Cheque cleared. It now counts as money in the bank.',
  'cheque-bounced': 'Cheque bounced. The invoice it paid is due again.',
}

// Notices after something succeeded (they never block it). The URL may carry several, comma-separated.
const WARNING_MESSAGES: Record<string, string> = {
  'negative-stock': 'Saved. Stock for one or more items is now below zero: record the purchase or correct the stock.',
  'payments-skipped': 'Some payments were left as they are: cheques, written-off debts, or dates in a locked period.',
  'over-credit-limit': 'Saved. This customer is now over their credit limit.',
}

// Errors that can come from any page (the rest are shown by the page itself)
const ERROR_MESSAGES: Record<string, string> = {
  'invalid-category': 'Choose another category name (up to 60 characters).',
  'nothing-selected': 'Tick some rows, or choose all matching.',
  'pick-mode': 'Choose where to move the payments: cash, UPI or bank.',
  'owner-only': 'Only the owner can do that.',
  'valuation-locked': 'Stock valuation is fixed once stock has moved.',
  'invalid-valuation': 'Choose a valuation method.',
  'period-locked': 'The books are locked for that date. Ask the owner to unlock them first.',
}

export function SearchParamToast() {
  const searchParams = useSearchParams()
  const router = useRouter()
  const pathname = usePathname()
  const success = searchParams.get('success')
  const error = searchParams.get('error')
  const warning = searchParams.get('warning')

  useEffect(() => {
    if (!success) return
    const message = MESSAGES[success]
    if (message) toast.success(message)
    // Remove the param from the URL without a navigation
    const params = new URLSearchParams(searchParams.toString())
    params.delete('success')
    const next = params.size > 0 ? `${pathname}?${params}` : pathname
    router.replace(next, { scroll: false })
  }, [success]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!warning) return
    for (const code of warning.split(',')) {
      const message = WARNING_MESSAGES[code]
      if (message) toast.warning(message)
    }
    const params = new URLSearchParams(searchParams.toString())
    params.delete('warning')
    router.replace(params.size > 0 ? `${pathname}?${params}` : pathname, { scroll: false })
  }, [warning]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!error || !ERROR_MESSAGES[error]) return
    toast.error(ERROR_MESSAGES[error])
    const params = new URLSearchParams(searchParams.toString())
    params.delete('error')
    router.replace(params.size > 0 ? `${pathname}?${params}` : pathname, { scroll: false })
  }, [error]) // eslint-disable-line react-hooks/exhaustive-deps

  return null
}
