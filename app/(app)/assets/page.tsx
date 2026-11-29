import Link from 'next/link'
import Decimal from 'decimal.js'
import { requireOwnerBusiness } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { formatINR } from '@/lib/gst'
import { todayIST } from '@/lib/dates'
import { accumulatedDepreciation, assetDepreciation, fyPeriod, fyStartYear } from '@/lib/depreciation'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { PageHeader, Card, CardHeader, Table, Th, Td, Badge, Button, Select, LinkButton, EmptyState, FormError } from '@/components/ui'
import { deleteAssetAction, postDepreciationAction } from './actions'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Fixed assets — Accountant' }

const ERRORS: Record<string, string> = {
  'has-depreciation': 'Depreciation has already been posted for this period. Delete that entry under Other entries first, then post the year again.',
  'period-locked': 'The books are locked for that date.',
  'bad-year': 'Choose a financial year.',
}

export default async function AssetsPage(props: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await props.searchParams
  const { business } = await requireOwnerBusiness()

  const [assets, posted] = await Promise.all([
    prisma.fixedAsset.findMany({ where: { businessId: business.id }, orderBy: { date: 'asc' } }),
    prisma.voucher.findMany({ where: { businessId: business.id, kind: 'DEPRECIATION' }, select: { period: true, amount: true } }),
  ])
  const thisYear = fyStartYear(todayIST())
  const latestPosted = posted.map((p) => Number(p.period?.slice(0, 4))).filter(Boolean).sort((a, b) => b - a)[0]
  const years = [thisYear, thisYear - 1, thisYear - 2]
  const postedYears = new Set(posted.map((p) => p.period))

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Fixed assets"
        description="Vehicles, machines, computers and furniture you keep using. Each loses value a little every year."
        action={<LinkButton href="/assets/new">Add asset</LinkButton>}
      />
      {error && ERRORS[error] && <FormError message={ERRORS[error]} />}

      <Card>
        <CardHeader title="Post a year's depreciation" description="One entry per financial year. Posting a year again replaces it, so assets you add later are included." />
        <form action={postDepreciationAction} className="flex flex-wrap items-end gap-3 p-4">
          <Select name="year" defaultValue={String(thisYear)} aria-label="Financial year" className="w-48">
            {years.map((y) => (
              <option key={y} value={y}>{fyPeriod(y)}{postedYears.has(fyPeriod(y)) ? ' (posted)' : ''}</option>
            ))}
          </Select>
          <Button type="submit" disabled={assets.length === 0}>Post depreciation</Button>
          <span className="text-xs text-muted">
            This year&apos;s charge: ₹{formatINR(assets.reduce((t, a) => t.plus(assetDepreciation(a, thisYear)), new Decimal(0)))}
          </span>
        </form>
      </Card>

      <Card>
        {assets.length === 0 ? (
          <EmptyState title="No fixed assets" description="Add a vehicle, machine or computer to start depreciating it." action={<LinkButton href="/assets/new">Add asset</LinkButton>} />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Asset</Th><Th>Bought</Th><Th numeric>Cost</Th><Th>Depreciation</Th>
                <Th numeric>Written off so far</Th><Th numeric>Value now</Th><Th><span className="sr-only">Actions</span></Th>
              </tr>
            </thead>
            <tbody>
              {assets.map((a) => {
                const so_far = latestPosted ? accumulatedDepreciation(a, latestPosted) : new Decimal(0)
                return (
                  <tr key={a.id} className="hover:bg-canvas">
                    <Td>{a.name}</Td>
                    <Td>{a.date.toLocaleDateString('en-IN', { timeZone: 'UTC' })}</Td>
                    <Td numeric>₹{formatINR(a.cost)}</Td>
                    <Td>{Number(a.ratePct)}% <Badge tone="neutral">{a.method === 'WDV' ? 'Reducing' : 'Straight line'}</Badge></Td>
                    <Td numeric>₹{formatINR(so_far)}</Td>
                    <Td numeric>₹{formatINR(new Decimal(a.cost.toString()).minus(so_far))}</Td>
                    <Td>
                      <ConfirmDeleteButton
                        action={deleteAssetAction}
                        hiddenFields={{ assetId: a.id }}
                        triggerLabel="Delete"
                        triggerVariant="ghost"
                        title={`Delete ${a.name}?`}
                        description="Use this for a mistake. The money you paid goes back into the account."
                        confirmLabel="Delete asset"
                      />
                    </Td>
                  </tr>
                )
              })}
            </tbody>
          </Table>
        )}
      </Card>
      <p className="text-sm text-muted">
        The yearly depreciation entry shows under <Link href="/vouchers?status=DEPRECIATION" className="text-brand hover:underline">Other entries</Link>.
      </p>
    </div>
  )
}
