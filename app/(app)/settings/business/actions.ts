'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireOwnerBusiness } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { audit } from '@/lib/audit'
import { businessSchema } from '@/lib/schemas/business'
import { type ActionState, actionError, fieldErrorsFrom } from '@/lib/action-result'

export async function updateBusinessAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business, userId } = await requireOwnerBusiness()

  const raw = Object.fromEntries(formData)
  const parsed = businessSchema.safeParse(raw)
  if (!parsed.success) {
    return actionError(
      'Please correct the highlighted fields.',
      fieldErrorsFrom(parsed.error),
    )
  }

  const d = parsed.data

  await prisma.business.updateMany({
    where: { id: business.id },
    data: {
      name: d.name,
      gstin: d.gstin?.toUpperCase() ?? null,
      stateCode: d.stateCode,
      address: d.address ?? null,
      phone: d.phone ?? null,
      email: d.email ?? null,
      invoicePrefix: d.invoicePrefix || 'INV-',
      nonGstPrefix: d.nonGstPrefix || 'BOS-',
      defaultPaymentTermsDays: d.defaultPaymentTermsDays ?? null,
      bankName: d.bankName ?? null,
      bankAccountNo: d.bankAccountNo ?? null,
      bankIfsc: d.bankIfsc ?? null,
      upiId: d.upiId ?? null,
      termsAndConditions: d.termsAndConditions ?? null,
    },
  })

  await audit({
    businessId: business.id,
    userId,
    action: 'settings.update',
    entity: 'Business',
    entityId: business.id,
    summary: `Changed business settings`,
  })

  revalidatePath('/', 'layout')
  return { status: 'success', message: 'Business details saved.' }
}

/** Choose how stock is valued. Only while no stock has moved: changing later would leave old movements valued the other way. */
export async function setStockValuationAction(formData: FormData): Promise<void> {
  const { business, userId } = await requireOwnerBusiness()
  const method = formData.get('stockValuation')
  if (method !== 'WEIGHTED_AVERAGE' && method !== 'FIFO') redirect('/settings/business?error=invalid-valuation')

  const result = await prisma.$transaction(async (tx) => {
    if ((await tx.stockLedger.count({ where: { businessId: business.id } })) > 0) return 'locked' as const
    await tx.business.updateMany({ where: { id: business.id }, data: { stockValuation: method } })
    return 'ok' as const
  })
  if (result === 'locked') redirect('/settings/business?error=valuation-locked')

  await audit({
    businessId: business.id,
    userId,
    action: 'settings.stock-valuation',
    entity: 'Business',
    entityId: business.id,
    summary: `Stock valuation set to ${method === 'FIFO' ? 'FIFO' : 'weighted average'}`,
  })
  revalidatePath('/settings/business')
  redirect('/settings/business?success=valuation-saved')
}
