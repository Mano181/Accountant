import { Prisma } from '@prisma/client'
import { prisma } from './db'

export interface LastRate { rate: string; discountPct: string; date: string; isGst: boolean; /** Loose units in the unit it was sold in. */ unitFactor: string }
/** By item id: what this customer last paid, and what anyone last paid. */
export interface LastRates { party: Record<string, LastRate>; anyone: Record<string, LastRate> }

async function latest(businessId: string, partyId: string | null, excludeInvoiceId?: string): Promise<Record<string, LastRate>> {
  const rows = await prisma.$queryRaw<{ itemId: string; rate: Prisma.Decimal; discountPct: Prisma.Decimal; date: Date; isGst: boolean; unitFactor: Prisma.Decimal }[]>`
    SELECT DISTINCT ON (l."itemId") l."itemId", l."rate", l."discountPct", i."date", i."isGst", l."unitFactor"
    FROM "InvoiceLine" l JOIN "Invoice" i ON i."id" = l."invoiceId"
    WHERE i."businessId" = ${businessId} AND i."status"::text <> 'CANCELLED' AND l."itemId" IS NOT NULL AND l."rate" > 0
      ${partyId ? Prisma.sql`AND i."partyId" = ${partyId}` : Prisma.empty}
      ${excludeInvoiceId ? Prisma.sql`AND i."id" <> ${excludeInvoiceId}` : Prisma.empty}
    ORDER BY l."itemId", i."date" DESC, i."createdAt" DESC`
  return Object.fromEntries(rows.map((r) => [r.itemId, {
    rate: String(Number(r.rate)), discountPct: String(Number(r.discountPct)), date: r.date.toISOString().slice(0, 10), isGst: r.isGst, unitFactor: String(Number(r.unitFactor)),
  }]))
}

/** The last sale rates to offer while billing. A walk-in has no history of their own. */
export async function lastRates(businessId: string, partyId: string | null, excludeInvoiceId?: string): Promise<LastRates> {
  const [party, anyone] = await Promise.all([
    partyId ? latest(businessId, partyId, excludeInvoiceId) : {},
    latest(businessId, null, excludeInvoiceId),
  ])
  return { party, anyone }
}
