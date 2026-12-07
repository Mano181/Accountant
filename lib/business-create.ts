import { prisma } from './db'

export interface NewBusinessData {
  name: string
  stateCode: string
  gstin?: string | null
  address?: string | null
  phone?: string | null
  email?: string | null
  invoicePrefix?: string
  nonGstPrefix?: string
}

/** The one way a business is created: its owner's membership and the Cash account every business starts with. */
export async function createBusinessForOwner(userId: string, d: NewBusinessData) {
  return prisma.business.create({
    data: {
      name: d.name,
      gstin: d.gstin?.toUpperCase() ?? null,
      stateCode: d.stateCode,
      address: d.address ?? null,
      phone: d.phone ?? null,
      email: d.email ?? null,
      invoicePrefix: d.invoicePrefix || 'INV-',
      nonGstPrefix: d.nonGstPrefix || 'BOS-',
      memberships: { create: { userId, role: 'OWNER' } },
      // Every business starts with a Cash account; bank accounts are added from Accounts
      moneyAccounts: { create: { name: 'Cash', type: 'CASH' } },
    },
  })
}
