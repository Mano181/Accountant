import type { Prisma } from '@prisma/client'

type Tx = Prisma.TransactionClient

/**
 * STOCK RULE (default, to confirm with the CA): a delivery challan moves no stock, carries no GST
 * and posts nothing to the ledger when it is issued. Stock leaves, and GST and the ledger apply,
 * only when an invoice is raised for it, through the normal invoice path. If the CA wants stock to
 * leave at dispatch, change it here and in lib/create-invoice.ts (the invoice would then have to
 * skip the lines it bills from a challan), not in lib/stock.ts.
 */
export const CHALLAN_MOVES_STOCK = false

/** The challan an invoice names can't be billed: not this business's, not open, or another customer's. */
export class ChallanLinkError extends Error {}

/** `?challan=a,b` / the hidden form field: a comma-separated list of ids, de-duplicated. */
export function parseChallanIds(v: string | null | undefined): string[] {
  return [...new Set((v ?? '').split(',').map((s) => s.trim()).filter(Boolean))]
}

/**
 * Mark the challans BILLED by an invoice. Call it in the invoice's transaction, after the invoice
 * row exists. Every challan must be this business's, still OPEN and for the invoice's customer;
 * claiming with updateMany means a double submit can't bill one twice.
 */
export async function claimChallans(
  tx: Tx,
  args: { businessId: string; challanIds: string[]; partyId: string | null | undefined; invoiceId: string },
): Promise<void> {
  const { businessId, challanIds, partyId, invoiceId } = args
  if (challanIds.length === 0) return
  if (!partyId) throw new ChallanLinkError('Choose the customer the challan was sent to.')
  const found = await tx.deliveryChallan.findMany({ where: { id: { in: challanIds }, businessId }, select: { partyId: true, status: true } })
  if (found.length !== challanIds.length) throw new ChallanLinkError('A delivery challan no longer exists.')
  if (found.some((c) => c.partyId !== partyId)) throw new ChallanLinkError('Challans can only be billed to the customer they were sent to.')
  const claimed = await tx.deliveryChallan.updateMany({
    where: { id: { in: challanIds }, businessId, partyId, status: 'OPEN' },
    data: { status: 'BILLED', invoiceId, billedAt: new Date() },
  })
  if (claimed.count !== challanIds.length) throw new ChallanLinkError('A delivery challan was already billed or is cancelled.')
}

/** The invoice was cancelled: its challans go back to OPEN so they can be billed again. */
export async function releaseChallans(tx: Tx, businessId: string, invoiceId: string): Promise<number> {
  const r = await tx.deliveryChallan.updateMany({
    where: { invoiceId, businessId, status: 'BILLED' },
    data: { status: 'OPEN', invoiceId: null, billedAt: null },
  })
  return r.count
}
