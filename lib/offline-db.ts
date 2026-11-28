import Dexie, { type Table } from 'dexie'

export interface OfflineDraft {
  id: string         // local UUID
  tempNumber: string // e.g. 'DRAFT-1748234567890'
  createdAt: number  // Date.now()
  status: 'pending' | 'syncing' | 'failed'
  error?: string
  payload: {
    partyId?: string
    placeOfSupplyState: string
    date: string
    dueDate?: string
    isGst: string   // 'true' | 'false'
    businessId?: string // business the draft was written for (server refuses a mismatch)
    clientId?: string   // idempotency key; defaults to the draft id at sync time
    lines: string   // JSON
    notes?: string
    ewayBillNo?: string
  }
}

class OfflineDatabase extends Dexie {
  drafts!: Table<OfflineDraft, string>

  constructor() {
    super('accountant-offline')
    this.version(1).stores({
      drafts: 'id, status, createdAt',
    })
  }
}

// Singleton — safe to call in both page and SW contexts
let instance: OfflineDatabase | undefined
export function getOfflineDb(): OfflineDatabase {
  return (instance ??= new OfflineDatabase())
}
