'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireBusiness } from '@/lib/tenant'
import { requireOwnerBusiness, staffEditError } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { audit } from '@/lib/audit'
import { checkOwnership } from '@/lib/guards'
import { periodLockError } from '@/lib/period'
import { nextDocumentNumber } from '@/lib/numbering'
import { saveIntent } from '@/lib/save-intent'
import { challanSchema, type ChallanInput } from '@/lib/schemas/challan'
import { type ActionState, actionError, fieldErrorsFrom } from '@/lib/action-result'

const lineData = (lines: ChallanInput['lines']) =>
  lines.map((l) => ({
    itemId: l.itemId ?? null,
    description: l.description,
    hsnCode: l.hsnCode ?? null,
    qty: String(l.qty),
    unit: l.unit,
  }))

/** Issuing a challan moves no stock and posts nothing (see lib/challans.ts); it only takes a number. */
export async function createChallanAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { business, userId } = await requireBusiness()
  const parsed = challanSchema.safeParse(Object.fromEntries(formData))
  if (!parsed.success) return actionError('Please correct the highlighted fields.', fieldErrorsFrom(parsed.error))
  const d = parsed.data

  const lock = periodLockError(business, d.date)
  if (lock) return actionError(lock)
  const ownership = await checkOwnership(business.id, { partyId: d.partyId, itemIds: d.lines.map((l) => l.itemId) }, 'customer')
  if (ownership) return actionError(ownership, { partyId: 'Choose a customer' })

  const challan = await prisma.$transaction(async (tx) => {
    const number = await nextDocumentNumber(tx, { businessId: business.id, series: 'DELIVERY_CHALLAN', prefix: 'DC-', date: d.date })
    return tx.deliveryChallan.create({
      data: {
        businessId: business.id,
        partyId: d.partyId,
        number,
        date: d.date,
        vehicleNo: d.vehicleNo ?? null,
        transport: d.transport ?? null,
        notes: d.notes ?? null,
        lines: { create: lineData(d.lines) },
      },
    })
  })

  await audit({ businessId: business.id, userId, action: 'challan.create', entity: 'DeliveryChallan', entityId: challan.id, summary: `Created delivery challan ${challan.number}` })
  revalidatePath('/delivery-challans')
  if (saveIntent(formData) === 'new') redirect('/delivery-challans/new?success=challan-created')
  redirect(`/delivery-challans/${challan.id}`)
}

export async function updateChallanAction(challanId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const { business, userId, role } = await requireBusiness()
  const parsed = challanSchema.safeParse(Object.fromEntries(formData))
  if (!parsed.success) return actionError('Please correct the highlighted fields.', fieldErrorsFrom(parsed.error))
  const d = parsed.data

  const existing = await prisma.deliveryChallan.findFirst({ where: { id: challanId, businessId: business.id } })
  if (!existing) return actionError('Challan not found.')
  if (existing.status !== 'OPEN') return actionError('Only an open challan can be edited.')
  const blocked = staffEditError(role, existing.date) ?? periodLockError(business, existing.date, d.date)
  if (blocked) return actionError(blocked)
  const ownership = await checkOwnership(business.id, { partyId: d.partyId, itemIds: d.lines.map((l) => l.itemId) }, 'customer')
  if (ownership) return actionError(ownership, { partyId: 'Choose a customer' })

  await prisma.$transaction(async (tx) => {
    // Re-check inside the transaction: a challan billed a moment ago must not change
    const open = await tx.deliveryChallan.updateMany({
      where: { id: challanId, businessId: business.id, status: 'OPEN' },
      data: { partyId: d.partyId, date: d.date, vehicleNo: d.vehicleNo ?? null, transport: d.transport ?? null, notes: d.notes ?? null },
    })
    if (open.count === 0) throw new Error('Only an open challan can be edited.')
    await tx.deliveryChallanLine.deleteMany({ where: { challanId } })
    await tx.deliveryChallanLine.createMany({ data: lineData(d.lines).map((l) => ({ ...l, challanId })) })
  })

  await audit({ businessId: business.id, userId, action: 'challan.update', entity: 'DeliveryChallan', entityId: challanId, summary: `Edited delivery challan ${existing.number}` })
  revalidatePath('/delivery-challans')
  revalidatePath(`/delivery-challans/${challanId}`)
  redirect(`/delivery-challans/${challanId}`)
}

/** Owner only. An open challan that will not be billed (goods came back, sent in error). */
export async function cancelChallanAction(formData: FormData) {
  const { business, userId } = await requireOwnerBusiness()
  const challanId = formData.get('challanId') as string
  const challan = await prisma.deliveryChallan.findFirst({ where: { id: challanId, businessId: business.id } })
  if (!challan) redirect('/delivery-challans')
  if (challan.status !== 'OPEN') redirect(`/delivery-challans/${challanId}?error=not-open`)
  if (periodLockError(business, challan.date)) redirect(`/delivery-challans/${challanId}?error=period-locked`)

  const done = await prisma.deliveryChallan.updateMany({ where: { id: challanId, businessId: business.id, status: 'OPEN' }, data: { status: 'CANCELLED' } })
  if (done.count === 0) redirect(`/delivery-challans/${challanId}?error=not-open`)

  await audit({ businessId: business.id, userId, action: 'challan.cancel', entity: 'DeliveryChallan', entityId: challanId, summary: `Cancelled delivery challan ${challan.number}` })
  revalidatePath('/delivery-challans')
  redirect(`/delivery-challans/${challanId}`)
}

/** Owner only. A billed challan can't be deleted; cancel the invoice first and it reopens. */
export async function deleteChallanAction(formData: FormData) {
  const { business, userId } = await requireOwnerBusiness()
  const challanId = formData.get('challanId') as string
  const challan = await prisma.deliveryChallan.findFirst({ where: { id: challanId, businessId: business.id } })
  if (!challan) redirect('/delivery-challans')
  if (challan.status === 'BILLED') redirect(`/delivery-challans/${challanId}?error=billed`)
  if (periodLockError(business, challan.date)) redirect(`/delivery-challans/${challanId}?error=period-locked`)

  const done = await prisma.deliveryChallan.deleteMany({ where: { id: challanId, businessId: business.id, status: { not: 'BILLED' } } })
  if (done.count === 0) redirect(`/delivery-challans/${challanId}?error=billed`)

  await audit({ businessId: business.id, userId, action: 'challan.delete', entity: 'DeliveryChallan', entityId: challanId, summary: `Deleted delivery challan ${challan.number}` })
  revalidatePath('/delivery-challans')
  redirect('/delivery-challans')
}
