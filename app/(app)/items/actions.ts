'use server'

import { postSource, removeSource } from '@/lib/ledger'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import Decimal from 'decimal.js'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { audit } from '@/lib/audit'
import { requireOwnerBusiness } from '@/lib/roles'
import { itemSchema, itemUnitsSchema, itemUpdateSchema } from '@/lib/schemas/item'
import { type ActionState, actionError, fieldErrorsFrom } from '@/lib/action-result'
import { todayIST } from '@/lib/dates'
import { moveStock } from '@/lib/stock'
import { packError, setItemUnitsTx } from '@/lib/item-units'
import { insertItemWithOpening } from '@/lib/item-create'
import { MAX_IMPORT_BYTES, parseItemSheet, type ImportState, type SkippedRow } from '@/lib/item-import'

export async function createItemAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business, userId, role } = await requireBusiness()

  const raw = Object.fromEntries(formData)
  const parsed = itemSchema.safeParse(raw)
  if (!parsed.success) {
    return actionError(
      'Please correct the highlighted fields.',
      fieldErrorsFrom(parsed.error),
    )
  }

  const d = parsed.data
  const bad = packError(d)
  if (bad) return actionError(bad.message, { [bad.field]: bad.message })
  await prisma.$transaction((tx) => insertItemWithOpening(tx, business.id, d, role))

  await audit({
    businessId: business.id,
    userId,
    action: 'item.create',
    entity: 'Item',
    entityId: null,
    summary: `Added item ${d.name}`,
  })

  revalidatePath('/items')
  redirect('/items')
}

/** The fields the line editors need from a freshly created item (same shape as a catalogue row). */
export type QuickItemResult =
  | {
      ok: true
      item: {
        id: string
        name: string
        hsnCode: string
        unit: string
        salePrice: string
        purchasePrice: string
        gstRatePct: string
        stockQty: string
      }
    }
  | { ok: false; error: string }

/**
 * Create an item from inside a line editor (invoice, purchase, estimate...). Same schema and
 * create path as the item form. Staff never set a cost, so their cost field is ignored.
 */
export async function quickCreateItemAction(input: {
  name: string
  salePrice?: string
  gstRatePct?: string
  hsnCode?: string
  unit?: string
  openingStock?: string
  purchasePrice?: string
}): Promise<QuickItemResult> {
  const { business, userId, role } = await requireBusiness()

  const parsed = itemSchema.safeParse({
    name: input.name,
    salePrice: input.salePrice || '0',
    gstRatePct: input.gstRatePct || '0',
    hsnCode: input.hsnCode ?? '',
    unit: input.unit || 'PCS',
    openingStock: input.openingStock || '0',
    purchasePrice: role === 'STAFF' ? '' : (input.purchasePrice ?? ''),
    barcode: '',
    category: '',
    wholesalePrice: '',
    lowStockAt: '',
  })
  if (!parsed.success) {
    return { ok: false, error: Object.values(fieldErrorsFrom(parsed.error))[0] ?? 'Check the details.' }
  }
  const d = parsed.data

  const item = await prisma.$transaction((tx) => insertItemWithOpening(tx, business.id, d, role))

  await audit({
    businessId: business.id,
    userId,
    action: 'item.create',
    entity: 'Item',
    entityId: item.id,
    summary: `Added item ${d.name}`,
  })

  revalidatePath('/items')
  return {
    ok: true,
    item: {
      id: item.id,
      name: item.name,
      hsnCode: item.hsnCode ?? '',
      unit: item.unit,
      salePrice: String(d.salePrice),
      purchasePrice: item.purchasePrice ? item.purchasePrice.toString() : '',
      gstRatePct: String(d.gstRatePct),
      stockQty: String(d.openingStock),
    },
  }
}

export async function updateItemAction(
  itemId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business, userId, role } = await requireBusiness()

  const raw = Object.fromEntries(formData)
  const parsed = itemUpdateSchema.safeParse(raw)
  if (!parsed.success) {
    return actionError(
      'Please correct the highlighted fields.',
      fieldErrorsFrom(parsed.error),
    )
  }

  const d = parsed.data
  // With two units, stock is counted in the loose one; it changes only through setItemUnitsAction
  const hasPack = await prisma.item.count({ where: { id: itemId, businessId: business.id, packUnit: { not: null } } })
  const result = await prisma.item.updateMany({
    where: { id: itemId, businessId: business.id },
    data: {
      name: d.name,
      hsnCode: d.hsnCode ?? null,
      barcode: d.barcode ?? null,
      ...(hasPack ? {} : { unit: d.unit }),
      salePrice: String(d.salePrice),
      wholesalePrice: d.wholesalePrice != null ? String(d.wholesalePrice) : null,
      category: d.category ?? null,
      // Staff never see or change cost prices
      ...(role === 'STAFF' ? {} : { purchasePrice: d.purchasePrice != null ? String(d.purchasePrice) : null }),
      gstRatePct: String(d.gstRatePct),
      lowStockAt: d.lowStockAt != null ? String(d.lowStockAt) : null,
    },
  })

  if (result.count === 0) {
    return actionError('That item no longer exists.')
  }

  await audit({
    businessId: business.id,
    userId,
    action: 'item.update',
    entity: 'Item',
    entityId: itemId,
    summary: `Edited item ${d.name}`,
  })

  revalidatePath('/items')
  redirect('/items')
}

/** Set the loose unit, the bigger one, and how many the bigger one holds. May restate the stock count. */
export async function setItemUnitsAction(itemId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const { business, userId } = await requireOwnerBusiness()
  const parsed = itemUnitsSchema.safeParse(Object.fromEntries(formData))
  if (!parsed.success) return actionError('Please correct the highlighted fields.', fieldErrorsFrom(parsed.error))
  const d = parsed.data
  const bad = packError(d)
  if (bad) return actionError(bad.message, { [bad.field]: bad.message })

  const result = await prisma.$transaction(async (tx) => {
    const r = await setItemUnitsTx(tx, business.id, itemId, {
      unit: d.unit, packUnit: d.packUnit ?? null, packSize: d.packSize ?? null, packPrice: d.packPrice ?? null, salePrice: d.salePrice ?? null,
    })
    if ('error' in r) return r
    await audit({
      businessId: business.id, userId, action: 'item.units', entity: 'Item', entityId: itemId,
      summary: d.packUnit ? `Set units: 1 ${d.packUnit} = ${d.packSize} ${d.unit}${r.convertedBy > 1 ? ', stock restated' : ''}` : `Set one unit: ${d.unit}`,
    }, tx)
    return r
  }, { timeout: 60_000 })
  if ('error' in result) return actionError(result.error)

  revalidatePath('/items')
  redirect(`/items/${itemId}?success=units-saved`)
}

export async function adjustStockAction(
  itemId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business, userId } = await requireOwnerBusiness()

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

  let already = false
  let missing = false
  await prisma.$transaction(async (tx) => {
    // Read inside the transaction so the difference is against the current stock
    const item = await tx.item.findFirst({ where: { id: itemId, businessId: business.id } })
    if (!item) {
      missing = true
      return
    }
    const delta = counted.minus(new Decimal(item.stockQty.toString())).toDecimalPlaces(3)
    if (delta.isZero()) {
      already = true
      return
    }
    await moveStock(tx, {
      businessId: business.id,
      itemId,
      qtyDelta: delta,
      date: todayIST(),
      reason: 'ADJUSTMENT',
      refType: 'ADJUSTMENT',
    })
  })
  if (missing) return actionError('That item no longer exists.')
  if (already) return { status: 'success', message: 'Stock already matches the counted figure.' }
  await audit({
    businessId: business.id,
    userId,
    action: 'stock.adjust',
    entity: 'Item',
    entityId: itemId,
    summary: `Adjusted stock to the counted ${counted.toString()}`,
  })

  return { status: 'success', message: 'Stock updated.' }
}

export async function deleteItemAction(formData: FormData) {
  const { business, userId } = await requireOwnerBusiness()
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

  const [estimateLines, creditLines, debitLines] = await Promise.all([
    prisma.estimateLine.count({ where: { itemId, estimate: { businessId: business.id } } }),
    prisma.creditNoteLine.count({ where: { itemId, creditNote: { businessId: business.id } } }),
    prisma.debitNoteLine.count({ where: { itemId, debitNote: { businessId: business.id } } }),
  ])
  if (estimateLines + creditLines + debitLines > 0) {
    redirect(`/items/${itemId}?error=has-invoices`)
  }

  await prisma.$transaction(async (tx) => {
    // Its stock-ledger rows (opening stock, corrections) go with it, and so do their journal entries
    const rows = await tx.stockLedger.findMany({ where: { itemId, businessId: business.id }, select: { id: true } })
    await tx.item.deleteMany({ where: { id: itemId, businessId: business.id } })
    for (const r of rows) await removeSource(tx, business.id, 'STOCK_MOVE', r.id)
  })
  await audit({
    businessId: business.id,
    userId,
    action: 'item.delete',
    entity: 'Item',
    entityId: itemId,
    summary: `Deleted an item`,
  })

  revalidatePath('/items')
  redirect('/items')
}

export async function importItemsAction(
  _prev: ImportState,
  formData: FormData,
): Promise<ImportState> {
  const { business, userId } = await requireBusiness()

  const file = formData.get('file')
  if (!(file instanceof File) || file.size === 0) {
    return { status: 'error', message: 'Choose a file to import.' }
  }
  if (file.size > MAX_IMPORT_BYTES) {
    return { status: 'error', message: 'That file is over 1 MB. Split it into smaller files.' }
  }
  if (!/\.(xlsx|xls|csv)$/i.test(file.name)) {
    return { status: 'error', message: 'Upload an .xlsx, .xls or .csv file.' }
  }

  let parsed
  try {
    parsed = parseItemSheet(Buffer.from(await file.arrayBuffer()))
  } catch (err) {
    return { status: 'error', message: err instanceof Error ? err.message : 'Could not read that file.' }
  }

  const skipped: SkippedRow[] = [...parsed.skipped]
  const existing = await prisma.item.findMany({
    where: { businessId: business.id },
    select: { name: true },
  })
  const seen = new Set(existing.map((i) => i.name.toLowerCase()))
  const toCreate = parsed.items.filter(({ row, data }) => {
    const key = data.name.toLowerCase()
    if (seen.has(key)) {
      skipped.push({ row, name: data.name, reason: 'An item with this name already exists' })
      return false
    }
    seen.add(key)
    return true
  })

  const today = todayIST()
  await prisma.$transaction(
    async (tx) => {
      for (const { data: d } of toCreate) {
        const cost = d.purchasePrice != null ? new Decimal(d.purchasePrice) : null
        const openingValue = cost ? cost.times(d.openingStock) : new Decimal(0)
        const item = await tx.item.create({
          data: {
            businessId: business.id,
            name: d.name,
            hsnCode: d.hsnCode ?? null,
            barcode: d.barcode ?? null,
            unit: d.unit,
            salePrice: String(d.salePrice),
            wholesalePrice: d.wholesalePrice != null ? String(d.wholesalePrice) : null,
            category: d.category ?? null,
            purchasePrice: cost ? cost.toString() : null,
            avgCost: cost ? cost.toString() : null,
            stockValue: openingValue.toString(),
            gstRatePct: String(d.gstRatePct),
            stockQty: String(d.openingStock),
            lowStockAt: d.lowStockAt != null ? String(d.lowStockAt) : null,
          },
        })
        if (d.openingStock > 0) {
          const opening = await tx.stockLedger.create({
            data: {
              businessId: business.id,
              itemId: item.id,
              date: today,
              qtyDelta: String(d.openingStock),
              valueDelta: openingValue.toString(),
              reason: 'OPENING',
              refType: 'ITEM',
              refId: item.id,
            },
          })
          await postSource(tx, business.id, 'STOCK_MOVE', opening.id)
        }
      }
    },
    { timeout: 120_000 },
  )

  revalidatePath('/items')
  await audit({
    businessId: business.id,
    userId,
    action: 'item.import',
    entity: 'Item',
    entityId: null,
    summary: `Imported ${toCreate.length} item${toCreate.length === 1 ? '' : 's'} from a file`,
  })

  skipped.sort((a, b) => a.row - b.row)
  return { status: 'done', created: toCreate.length, skipped }
}
