import { prisma } from './db'
import type { Prisma } from '@prisma/client'

type Client = Prisma.TransactionClient | typeof prisma

export interface AuditEntry {
  businessId: string
  userId?: string | null
  action: string // "invoice.cancel"
  entity: string // "Invoice"
  entityId?: string | null
  summary: string
}

/**
 * Record who did what. Pass the transaction client to write it atomically with the change.
 * Never throws into the caller's flow when used with the default client: a failed log write
 * must not undo a completed business action.
 */
export async function audit(entry: AuditEntry, client: Client = prisma): Promise<void> {
  const write = async () => {
    let userName = 'System'
    if (entry.userId) {
      const u = await client.user.findUnique({
        where: { id: entry.userId },
        select: { name: true, email: true },
      })
      userName = u?.name || u?.email || 'Unknown user'
    }
    await client.auditLog.create({
      data: {
        businessId: entry.businessId,
        userId: entry.userId ?? null,
        userName,
        action: entry.action,
        entity: entry.entity,
        entityId: entry.entityId ?? null,
        summary: entry.summary.slice(0, 500),
      },
    })
  }
  if (client === prisma) {
    try {
      await write()
    } catch (err) {
      console.error('audit log write failed', err)
    }
  } else {
    await write()
  }
}
