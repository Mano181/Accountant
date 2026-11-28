import { prisma } from './db'

/**
 * Tenant ownership check for documents that reference a party and/or items.
 * Returns an error message if any referenced record is missing or belongs to another
 * business, otherwise null. Every document action (invoice, credit/debit note,
 * estimate, POS, purchase) must call this before writing.
 */
export async function checkOwnership(
  businessId: string,
  refs: { partyId?: string | null; itemIds?: (string | null | undefined)[] },
  partyLabel = 'party',
): Promise<string | null> {
  if (refs.partyId) {
    const party = await prisma.party.findFirst({
      where: { id: refs.partyId, businessId },
      select: { id: true },
    })
    if (!party) return `Select a valid ${partyLabel}.`
  }
  const itemIds = [...new Set((refs.itemIds ?? []).filter((i): i is string => Boolean(i)))]
  if (itemIds.length > 0) {
    const count = await prisma.item.count({ where: { id: { in: itemIds }, businessId } })
    if (count !== itemIds.length) return 'One of the selected items no longer exists.'
  }
  return null
}
