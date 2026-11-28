import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { prisma } from './db'
import { currentUser } from './auth'

export const ACTIVE_BUSINESS_COOKIE = 'activeBusinessId'

export interface ActiveBusiness {
  id: string
  name: string
  gstin: string | null
  stateCode: string
  address: string | null
  phone: string | null
  email: string | null
  logoUrl: string | null
  invoicePrefix: string
  nonGstPrefix: string
  defaultPaymentTermsDays: number | null
  /** Documents dated on or before this day are locked (GST already filed). */
  lockedThrough: Date | null
}

export class TenantAccessError extends Error {
  constructor(message = 'Not found') {
    super(message)
    this.name = 'TenantAccessError'
  }
}

export function assertOwned<T extends object>(
  record: T | null | undefined,
): asserts record is T {
  if (!record) throw new TenantAccessError('Not found')
}

export type MemberRole = 'OWNER' | 'STAFF'

export async function requireBusiness(): Promise<{
  userId: string
  business: ActiveBusiness
  role: MemberRole
}> {
  const user = await currentUser()
  if (!user) redirect('/sign-in')
  // An owner-issued temporary password must be replaced before anything else
  if (user.mustChangePassword) redirect('/account/password')
  const userId = user.id

  const jar = await cookies()
  const cookieBusinessId = jar.get(ACTIVE_BUSINESS_COOKIE)?.value

  if (cookieBusinessId) {
    const membership = await prisma.membership.findUnique({
      where: { userId_businessId: { userId, businessId: cookieBusinessId } },
      include: { business: true },
    })
    if (membership) {
      return { userId, business: membership.business, role: membership.role }
    }
  }

  // Fall back to oldest membership
  const membership = await prisma.membership.findFirst({
    where: { userId },
    orderBy: { business: { createdAt: 'asc' } },
    include: { business: true },
  })

  if (!membership) redirect('/onboarding')

  return { userId, business: membership.business, role: membership.role }
}

export async function listBusinesses(
  userId: string,
): Promise<{ id: string; name: string }[]> {
  const memberships = await prisma.membership.findMany({
    where: { userId },
    orderBy: { business: { createdAt: 'asc' } },
    include: { business: { select: { id: true, name: true } } },
  })
  return memberships.map((m) => m.business)
}
