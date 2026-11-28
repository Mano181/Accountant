import { prisma } from '@/lib/db'
import { requireOwnerBusiness } from '@/lib/roles'
import { PageHeader, Card, CardHeader, Badge, Button, Input, FormError } from '@/components/ui'
import { AddStaffForm, BooksLockForm } from './team-forms'
import { removeStaffAction, resetStaffPasswordAction } from './actions'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Team & security — Accountant' }

export default async function TeamPage(props: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await props.searchParams
  const { business, userId } = await requireOwnerBusiness()

  const members = await prisma.membership.findMany({
    where: { businessId: business.id },
    include: { user: { select: { name: true, email: true, mustChangePassword: true } } },
    orderBy: { role: 'asc' },
  })

  return (
    <div className="grid max-w-3xl gap-6">
      <PageHeader title="Team & security" description="Who can sign in, and when the books are closed." />

      {error === 'short-password' && <FormError message="The temporary password must be at least 8 characters." />}

      <Card>
        <CardHeader title="People" description="Staff can bill, take payments and add parties, items and purchases. They cannot delete or cancel, see reports or cost prices, or change settings." />
        <div className="divide-y divide-line">
          {members.map((m) => (
            <div key={m.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
              <div>
                <p className="font-medium">
                  {m.user.name || m.user.email}
                  {m.userId === userId && <span className="text-muted"> (you)</span>}
                </p>
                <p className="text-xs text-muted">{m.user.email}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={m.role === 'OWNER' ? 'brand' : 'neutral'}>{m.role === 'OWNER' ? 'Owner' : 'Staff'}</Badge>
                {m.user.mustChangePassword && <Badge tone="warning">Temporary password</Badge>}
                {m.role === 'STAFF' && (
                  <>
                    <form action={resetStaffPasswordAction} className="flex gap-2">
                      <input type="hidden" name="membershipId" value={m.id} />
                      <Input name="password" type="text" placeholder="New temporary password" minLength={8} autoComplete="off" required className="w-48" />
                      <Button type="submit" variant="secondary" size="sm">Reset password</Button>
                    </form>
                    <form action={removeStaffAction}>
                      <input type="hidden" name="membershipId" value={m.id} />
                      <Button type="submit" variant="ghost" size="sm">Remove</Button>
                    </form>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      </Card>

      <Card className="p-6">
        <h2 className="mb-4 text-sm font-semibold">Add a staff member</h2>
        <AddStaffForm />
      </Card>

      <Card className="p-6">
        <h2 className="mb-1 text-sm font-semibold">Lock the books</h2>
        <p className="mb-4 text-sm text-muted">
          After you file GST for a month, lock it. Nobody can then create, edit or cancel invoices, purchases or notes dated on or before the lock date.
        </p>
        <BooksLockForm current={business.lockedThrough ? business.lockedThrough.toISOString().slice(0, 10) : ''} />
      </Card>
    </div>
  )
}
