'use server'

import Decimal from 'decimal.js'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireOwnerBusiness } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { audit } from '@/lib/audit'
import { accountForMode } from '@/lib/accounts'
import { periodLockError } from '@/lib/period'
import { postSource, removeSource } from '@/lib/ledger'
import { assetSchema } from '@/lib/schemas/asset'
import { assetDepreciation, fyEnd, fyPeriod } from '@/lib/depreciation'
import { type ActionState, actionError, fieldErrorsFrom } from '@/lib/action-result'

export async function createAssetAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { business, userId } = await requireOwnerBusiness()
  const parsed = assetSchema.safeParse(Object.fromEntries(formData))
  if (!parsed.success) return actionError('Please correct the highlighted fields.', fieldErrorsFrom(parsed.error))
  const d = parsed.data
  const lock = periodLockError(business, d.date)
  if (lock) return actionError(lock)

  const accountId = await accountForMode(prisma, business.id, 'CASH', d.accountId || null)
  const id = await prisma.$transaction(async (tx) => {
    const a = await tx.fixedAsset.create({
      data: {
        businessId: business.id,
        name: d.name,
        date: d.date,
        cost: String(d.cost),
        ratePct: String(d.ratePct),
        method: d.method,
        accountId,
        notes: d.notes ?? null,
      },
    })
    await postSource(tx, business.id, 'FIXED_ASSET', a.id)
    return a.id
  })
  await audit({ businessId: business.id, userId, action: 'asset.create', entity: 'FixedAsset', entityId: id, summary: `Bought fixed asset ${d.name} for ₹${d.cost.toFixed(2)}` })
  revalidatePath('/assets')
  redirect('/assets?success=asset-saved')
}

/**
 * Depreciation for one financial year across every asset, as a single entry (one per year; posting
 * the year again replaces it, so assets added later are picked up).
 */
export async function postDepreciationAction(formData: FormData) {
  const { business, userId } = await requireOwnerBusiness()
  const year = Number(formData.get('year'))
  if (!Number.isInteger(year) || year < 1990 || year > 2200) redirect('/assets?error=bad-year')

  const end = fyEnd(year)
  if (periodLockError(business, end)) redirect('/assets?error=period-locked')

  const assets = await prisma.fixedAsset.findMany({ where: { businessId: business.id } })
  const total = assets.reduce((t, a) => t.plus(assetDepreciation(a, year)), new Decimal(0))
  const period = fyPeriod(year)

  await prisma.$transaction(async (tx) => {
    const existing = await tx.voucher.findFirst({ where: { businessId: business.id, kind: 'DEPRECIATION', period } })
    if (total.isZero()) {
      if (existing) {
        await tx.voucher.delete({ where: { id: existing.id } })
        await removeSource(tx, business.id, 'VOUCHER', existing.id)
      }
      return
    }
    const data = { date: end, amount: total.toString(), narration: `Depreciation for ${period}` }
    const v = existing
      ? await tx.voucher.update({ where: { id: existing.id }, data })
      : await tx.voucher.create({ data: { businessId: business.id, kind: 'DEPRECIATION', period, ...data } })
    await postSource(tx, business.id, 'VOUCHER', v.id)
  })

  await audit({ businessId: business.id, userId, action: 'asset.depreciation', entity: 'FixedAsset', entityId: null, summary: `Posted depreciation of ₹${total.toFixed(2)} for ${period}` })
  revalidatePath('/assets')
  redirect(`/assets?success=${total.isZero() ? 'depreciation-none' : 'depreciation-posted'}`)
}

export async function deleteAssetAction(formData: FormData) {
  const { business, userId } = await requireOwnerBusiness()
  const id = String(formData.get('assetId'))
  const asset = await prisma.fixedAsset.findFirst({ where: { id, businessId: business.id } })
  if (!asset) redirect('/assets')
  if (periodLockError(business, asset.date)) redirect('/assets?error=period-locked')

  // Depreciation already posted includes this asset: it has to be posted again without it first
  const posted = await prisma.voucher.count({ where: { businessId: business.id, kind: 'DEPRECIATION', date: { gte: asset.date } } })
  if (posted > 0) redirect('/assets?error=has-depreciation')

  await prisma.$transaction(async (tx) => {
    await tx.fixedAsset.delete({ where: { id } })
    await removeSource(tx, business.id, 'FIXED_ASSET', id)
  })
  await audit({ businessId: business.id, userId, action: 'asset.delete', entity: 'FixedAsset', entityId: id, summary: `Deleted fixed asset ${asset.name}` })
  revalidatePath('/assets')
  redirect('/assets?success=asset-deleted')
}
