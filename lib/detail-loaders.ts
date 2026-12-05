import { prisma } from './db'

/** An invoice with everything its page and preview drawer show, scoped to the business. */
export function loadInvoiceDetail(businessId: string, id: string) {
  return prisma.invoice.findFirst({
    where: { id, businessId },
    include: {
      party: true,
      lines: { orderBy: { id: 'asc' } },
      allocations: { include: { payment: true }, orderBy: { payment: { createdAt: 'desc' } } },
    },
  })
}

/** A purchase bill with everything its page and preview drawer show, scoped to the business. */
export function loadPurchaseDetail(businessId: string, id: string) {
  return prisma.purchase.findFirst({
    where: { id, businessId },
    include: {
      party: true,
      lines: { orderBy: { id: 'asc' } },
      allocations: { include: { payment: true }, orderBy: { payment: { createdAt: 'desc' } } },
    },
  })
}
