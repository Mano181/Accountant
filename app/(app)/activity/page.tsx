import { prisma } from '@/lib/db'
import type { Prisma } from '@prisma/client'
import { requireOwnerBusiness } from '@/lib/roles'
import { PageHeader, Card, Table, Th, Td, Badge, EmptyState, PaginationBar, Field, Input, Select, Button } from '@/components/ui'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Activity — Accountant' }

const PAGE_SIZE = 50
const IST = 'Asia/Kolkata'

const ACTION_TONE = (action: string) =>
  /\.(cancel|delete|remove)$/.test(action) ? 'danger' : /\.(create|add|record|import)$/.test(action) ? 'positive' : 'neutral'

/** "saleorder.create" is stored; the owner reads "Sale order added". */
const WORDS: Record<string, string> = {
  creditnote: 'sales return', debitnote: 'purchase return', saleorder: 'sale order', purchaseorder: 'purchase order',
  baddebt: 'bad debt', writeoff: 'write-off', vyapar: 'Vyapar import', create: 'added', update: 'edited', delete: 'deleted',
  cancel: 'cancelled', apply: 'applied', record: 'recorded', add: 'added', remove: 'removed', adjust: 'corrected',
  import: 'imported', reopen: 'reopened', bill: 'billed', convert: 'converted', lock: 'lock changed', move: 'moved', units: 'units changed',
}
const actionLabel = (action: string) => {
  const text = action.split('.').map((w) => WORDS[w] ?? w).join(' ')
  return text[0].toUpperCase() + text.slice(1)
}

export default async function ActivityPage(props: {
  searchParams: Promise<{ page?: string; user?: string; day?: string }>
}) {
  const { page: pageStr, user, day } = await props.searchParams
  const page = Math.max(1, parseInt(pageStr ?? '1', 10) || 1)
  const { business } = await requireOwnerBusiness()

  const validDay = day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : undefined
  const where: Prisma.AuditLogWhereInput = {
    businessId: business.id,
    ...(user ? { userId: user } : {}),
    ...(validDay
      ? {
          createdAt: {
            gte: new Date(`${validDay}T00:00:00+05:30`),
            lt: new Date(new Date(`${validDay}T00:00:00+05:30`).getTime() + 86_400_000),
          },
        }
      : {}),
  }

  const [rows, total, people] = await Promise.all([
    prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE }),
    prisma.auditLog.count({ where }),
    prisma.membership.findMany({
      where: { businessId: business.id },
      include: { user: { select: { id: true, name: true, email: true } } },
    }),
  ])

  const fmt = new Intl.DateTimeFormat('en-IN', { timeZone: IST, dateStyle: 'medium', timeStyle: 'short' })

  return (
    <div className="grid gap-6">
      <PageHeader title="Activity" description="Who did what, and when." />

      <Card className="p-4">
        <form className="flex flex-wrap items-end gap-3">
          <Field label="Person" htmlFor="user">
            <Select id="user" name="user" defaultValue={user ?? ''}>
              <option value="">Everyone</option>
              {people.map((m) => (
                <option key={m.userId} value={m.userId}>{m.user.name || m.user.email}</option>
              ))}
            </Select>
          </Field>
          <Field label="Day" htmlFor="day">
            <Input id="day" name="day" type="date" defaultValue={validDay ?? ''} />
          </Field>
          <Button type="submit">Filter</Button>
        </form>
      </Card>

      <Card>
        {rows.length === 0 ? (
          <EmptyState title="No activity yet" description="Actions like creating invoices, recording payments and cancelling documents appear here." />
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>When</Th>
                  <Th>Who</Th>
                  <Th>What</Th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="hover:bg-canvas">
                    <Td className="whitespace-nowrap text-muted">{fmt.format(r.createdAt)}</Td>
                    <Td>{r.userName}</Td>
                    <Td>
                      <Badge tone={ACTION_TONE(r.action)} className="mr-2">{actionLabel(r.action)}</Badge>
                      {r.summary}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <PaginationBar
              page={page}
              pageSize={PAGE_SIZE}
              total={total}
              basePath="/activity"
              extraParams={{ ...(user ? { user } : {}), ...(validDay ? { day: validDay } : {}) }}
            />
          </>
        )}
      </Card>
    </div>
  )
}
