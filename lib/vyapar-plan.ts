import { prisma } from './db'
import {
  matchParty, nameKey, parseVyaparParties, parseVyaparStock, typeConflict,
  type VyaparItem, type VyaparParty, type VyaparPartyParse, type VyaparStockParse,
} from './vyapar-import'
import { readVyaparBackup, type ParsedBackup } from './vyapar-backup'

export interface PlanParty extends VyaparParty {
  existing: { id: string; type: string; openingBalance: string } | null
  /** An existing party of the other type: its opening can't take this direction. */
  conflict: boolean
  defaultSkip: boolean
}

export interface PlanItem extends VyaparItem {
  existing: { id: string; stockQty: string } | null
  defaultSkip: boolean
}

export interface Plan {
  parties: PlanParty[]
  items: PlanItem[]
  partyParse: VyaparPartyParse | null
  stockParse: VyaparStockParse | null
  /** Set when the rows came from a Vyapar backup rather than the two reports. */
  backup: ParsedBackup | null
}

/** Read the uploaded reports and match every row against the business's existing parties and items. Read-only. */
export async function buildPlan(businessId: string, files: { party?: Buffer | null; stock?: Buffer | null; backup?: Buffer | null }): Promise<Plan> {
  // A backup carries both lists in the same shapes the report parsers give, so everything below is shared.
  const backup = files.backup ? await readVyaparBackup(new Uint8Array(files.backup)) : null
  const partyParse: VyaparPartyParse | null = backup
    ? {
        parties: backup.parties, skipped: backup.skipped,
        totals: { receivable: backup.totals.parties.receivable, payable: backup.totals.parties.payable, count: backup.totals.parties.count },
        declared: null, warnings: backup.warnings,
      }
    : files.party ? parseVyaparParties(files.party) : null
  const stockParse: VyaparStockParse | null = backup
    ? {
        items: backup.items, skipped: [],
        totals: { count: backup.totals.items.count, qty: backup.totals.items.qty, negativeCount: backup.totals.items.negativeCount, zeroCount: backup.totals.items.zeroCount, value: backup.totals.items.value },
        declared: null, warnings: [],
      }
    : files.stock ? parseVyaparStock(files.stock) : null

  const parties: PlanParty[] = []
  if (partyParse) {
    const existing = (await prisma.party.findMany({
      where: { businessId },
      select: { id: true, name: true, type: true, gstin: true, phone: true, openingBalance: true },
    })).map((p) => ({ ...p, openingBalance: p.openingBalance.toString() }))
    for (const p of partyParse.parties) {
      const m = matchParty(existing, p)
      const conflict = m ? typeConflict(m.type, p.direction) : false
      parties.push({
        ...p,
        existing: m ? { id: m.id, type: m.type, openingBalance: m.openingBalance } : null,
        conflict,
        defaultSkip: p.duplicate || conflict,
      })
    }
  }

  const items: PlanItem[] = []
  if (stockParse) {
    const existing = await prisma.item.findMany({ where: { businessId }, select: { id: true, name: true, stockQty: true } })
    const byName = new Map(existing.map((i) => [nameKey(i.name), i]))
    for (const it of stockParse.items) {
      const m = byName.get(nameKey(it.name))
      items.push({
        ...it,
        existing: m ? { id: m.id, stockQty: m.stockQty.toString() } : null,
        defaultSkip: it.duplicate,
      })
    }
  }
  return { parties, items, partyParse, stockParse, backup }
}
