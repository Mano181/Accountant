import { redirect } from 'next/navigation'
import { requireBusiness } from './tenant'
import { todayIST } from './dates'

/**
 * Like requireBusiness(), but for owner-only pages and actions (reports, settings, deletes,
 * cancels, stock adjustments, cost prices). Staff are sent back to the dashboard.
 *
 * Kept in its own module so tests that mock `@/lib/tenant` (and so supply no role) behave as
 * the owner.
 */
export async function requireOwnerBusiness() {
  const ctx = await requireBusiness()
  if (ctx.role === 'STAFF') redirect('/dashboard?error=owner-only')
  return ctx
}

export const isOwner = (role: string | undefined) => role !== 'STAFF'

/** Staff may only edit documents dated today; older ones need the owner. */
export function staffEditError(role: string | undefined, docDate: Date): string | null {
  if (role === 'STAFF' && docDate.getTime() < todayIST().getTime()) {
    return 'Staff can only edit documents dated today. Ask the owner to make this change.'
  }
  return null
}
