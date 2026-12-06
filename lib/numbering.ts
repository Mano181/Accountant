import type { Prisma } from '@prisma/client'

export type DocumentSeries = 'INVOICE' | 'NONGST' | 'CREDIT_NOTE' | 'DEBIT_NOTE' | 'SALE_ORDER' | 'PURCHASE_ORDER' | 'PROFORMA' | 'DELIVERY_CHALLAN'

/** GST rule 46: a document number is at most 16 characters (letters, digits, "/" and "-"). */
export const MAX_DOCUMENT_NUMBER_LENGTH = 16

/** Indian financial year of a date as "26-27" (April to March). */
export function fyCode(date: Date): string {
  const y = date.getUTCFullYear()
  const start = date.getUTCMonth() >= 3 ? y : y - 1
  const yy = (n: number) => String(n % 100).padStart(2, '0')
  return `${yy(start)}-${yy(start + 1)}`
}

/**
 * INV/26-27/0001. The prefix's trailing "-" or "/" is dropped, and the prefix is shortened if
 * needed so the whole number stays within 16 characters.
 */
export function formatDocumentNumber(prefix: string, fy: string, seq: number): string {
  const digits = String(seq).padStart(4, '0')
  const tail = `/${fy}/${digits}`
  const base = prefix.trim().replace(/[-/\s]+$/, '')
  return base.slice(0, MAX_DOCUMENT_NUMBER_LENGTH - tail.length) + tail
}

/**
 * Take the next number in a business's series for the financial year of `date`.
 * One atomic upsert, so concurrent creates never get the same number; it runs in the caller's
 * transaction, so a failed create doesn't burn a number.
 */
export async function nextDocumentNumber(
  tx: Prisma.TransactionClient,
  args: { businessId: string; series: DocumentSeries; prefix: string; date: Date },
): Promise<string> {
  const fy = fyCode(args.date)
  const rows = await tx.$queryRaw<{ next: number }[]>`
    INSERT INTO "DocumentCounter" ("id", "businessId", "series", "fy", "next")
    VALUES (${crypto.randomUUID()}, ${args.businessId}, ${args.series}, ${fy}, 1)
    ON CONFLICT ("businessId", "series", "fy")
    DO UPDATE SET "next" = "DocumentCounter"."next" + 1
    RETURNING "next"`
  return formatDocumentNumber(args.prefix, fy, rows[0].next)
}
