'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import Decimal from 'decimal.js'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { itemSchema, itemUpdateSchema } from '@/lib/schemas/item'
import { type ActionState, actionError, fieldErrorsFrom } from '@/lib/action-result'
import { money } from '@/lib/gst'

export async function createItemAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business } = await requireBusiness()

  const raw = Object.fromEntries(formData)
  const parsed = itemSchema.safeParse(raw)
  if (!parsed.success) {
    return actionError(
      'Please correct the highlighted fields.',
      fieldErrorsFrom(parsed.error),
    )
  }

  const d = parsed.data
  await prisma.$transaction(async (tx) => {
    const item = await tx.item.create({
      data: {
        businessId: business.id,
        name: d.name,
        hsnCode: d.hsnCode ?? null,
        barcode: d.barcode ?? null,
        unit: d.unit,
        salePrice: String(d.salePrice),
        purchasePrice: d.purchasePrice != null ? String(d.purchasePrice) : null,
        gstRatePct: String(d.gstRatePct),
        stockQty: String(d.openingStock),
        lowStockAt: d.lowStockAt != null ? String(d.lowStockAt) : null,
      },
    })

    if (d.openingStock > 0) {
      await tx.stockLedger.create({
        data: {
          businessId: business.id,
          itemId: item.id,
          date: new Date(),
          qtyDelta: String(d.openingStock),
          reason: 'OPENING',
          refType: 'ITEM',
          refId: item.id,
        },
      })
    }
  })

  revalidatePath('/items')
  redirect('/items')
}

export async function updateItemAction(
  itemId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business } = await requireBusiness()

  const raw = Object.fromEntries(formData)
  const parsed = itemUpdateSchema.safeParse(raw)
  if (!parsed.success) {
    return actionError(
      'Please correct the highlighted fields.',
      fieldErrorsFrom(parsed.error),
    )
  }

  const d = parsed.data
  const result = await prisma.item.updateMany({
    where: { id: itemId, businessId: business.id },
    data: {
      name: d.name,
      hsnCode: d.hsnCode ?? null,
      barcode: d.barcode ?? null,
      unit: d.unit,
      salePrice: String(d.salePrice),
      purchasePrice: d.purchasePrice != null ? String(d.purchasePrice) : null,
      gstRatePct: String(d.gstRatePct),
      lowStockAt: d.lowStockAt != null ? String(d.lowStockAt) : null,
    },
  })

  if (result.count === 0) {
    return actionError('That item no longer exists.')
  }

  revalidatePath('/items')
  redirect('/items')
}

export async function adjustStockAction(
  itemId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business } = await requireBusiness()

  const raw = formData.get('countedQty')
  if (raw === null || raw === '') {
    return actionError('Enter the counted stock.', {
      countedQty: 'Enter a quantity of zero or more',
    })
  }
  const counted = new Decimal(String(raw))
  if (!counted.isFinite() || counted.isNaN() || counted.lessThan(0)) {
    return actionError('Enter the counted stock.', {
      countedQty: 'Enter a quantity of zero or more',
    })
  }

  const item = await prisma.item.findFirst({
    where: { id: itemId, businessId: business.id },
  })
  if (!item) return actionError('That item no longer exists.')

  const current = money(item.stockQty)
  const delta = money(counted.minus(current))

  if (delta.isZero()) {
    return { status: 'success', message: 'Stock already matches the counted figure.' }
  }

  await prisma.$transaction(async (tx) => {
    await tx.stockLedger.create({
      data: {
        businessId: business.id,
        itemId,
        date: new Date(),
        qtyDelta: delta.toString(),
        reason: 'ADJUSTMENT',
        refType: 'ADJUSTMENT',
        refId: null,
      },
    })
    await tx.item.update({
      where: { id: itemId },
      data: { stockQty: counted.toString() },
    })
  })

  return { status: 'success', message: 'Stock updated.' }
}

export async function deleteItemAction(formData: FormData) {
  const { business } = await requireBusiness()
  const itemId = formData.get('itemId') as string

  const invoiceLineCount = await prisma.invoiceLine.count({
    where: { itemId, invoice: { businessId: business.id } },
  })
  if (invoiceLineCount > 0) {
    redirect(`/items/${itemId}?error=has-invoices`)
  }

  const purchaseLineCount = await prisma.purchaseLine.count({
    where: { itemId, purchase: { businessId: business.id } },
  })
  if (purchaseLineCount > 0) {
    redirect(`/items/${itemId}?error=has-invoices`)
  }

  await prisma.item.deleteMany({ where: { id: itemId, businessId: business.id } })
  revalidatePath('/items')
  redirect('/items')
}
