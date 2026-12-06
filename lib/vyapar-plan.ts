import { prisma } from './db'
import {
  matchParty, nameKey, parseVyaparParties, parseVyaparStock, typeConflict,
  type VyaparItem, type VyaparParty, type VyaparPartyParse, type VyaparStockParse,
} from './vyapar-import'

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
}

/** Read the uploaded reports and match every row against the business's existing parties and items. Read-only. */
export async function buildPlan(businessId: string, files: { party?: Buffer | null; stock?: Buffer | null }): Promise<Plan> {
  const partyParse = files.party ? parseVyaparParties(files.party) : null
  const stockParse = files.stock ? parseVyaparStock(files.stock) : null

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
  return { parties, items, partyParse, stockParse }
}
