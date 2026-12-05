'use server'

import { postSource, postSources, removeSource } from '@/lib/ledger'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireBusiness } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { audit } from '@/lib/audit'
import { MAX_IMPORT_BYTES, type ImportState, type SkippedRow } from '@/lib/item-import'
import { parsePartySheet } from '@/lib/party-import'
import { requireOwnerBusiness } from '@/lib/roles'
import { partySchema } from '@/lib/schemas/party'
import { STATE_CODES, stateCodeFromGstin } from '@/lib/states'
import { type ActionState, actionError, fieldErrorsFrom } from '@/lib/action-result'

export async function createPartyAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business, userId } = await requireBusiness()

  const raw = Object.fromEntries(formData)
  const parsed = partySchema.safeParse(raw)
  if (!parsed.success) {
    return actionError(
      'Please correct the highlighted fields.',
      fieldErrorsFrom(parsed.error),
    )
  }

  const d = parsed.data
  await prisma.$transaction(async (tx) => {
    const party = await tx.party.create({
      data: {
        businessId: business.id,
        type: d.type,
        name: d.name,
        phone: d.phone ?? null,
        email: d.email ?? null,
        gstin: d.gstin?.toUpperCase() ?? null,
        stateCode: d.stateCode ?? null,
        billingAddress: d.billingAddress ?? null,
        openingBalance: String(d.openingBalance),
        priceLevel: d.priceLevel,
        creditLimit: d.creditLimit != null ? String(d.creditLimit) : null,
      },
    })
    await postSource(tx, business.id, 'PARTY_OPEN', party.id)
  })

  await audit({
    businessId: business.id,
    userId,
    action: 'party.create',
    entity: 'Party',
    entityId: null,
    summary: `Added party ${d.name}`,
  })

  revalidatePath('/parties')
  redirect('/parties')
}

export async function updatePartyAction(
  partyId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { business, userId } = await requireBusiness()

  const raw = Object.fromEntries(formData)
  const parsed = partySchema.safeParse(raw)
  if (!parsed.success) {
    return actionError(
      'Please correct the highlighted fields.',
      fieldErrorsFrom(parsed.error),
    )
  }

  const d = parsed.data
  const result = await prisma.$transaction(async (tx) => {
    const updated = await tx.party.updateMany({
      where: { id: partyId, businessId: business.id },
      data: {
        type: d.type,
        name: d.name,
        phone: d.phone ?? null,
        email: d.email ?? null,
        gstin: d.gstin?.toUpperCase() ?? null,
        stateCode: d.stateCode ?? null,
        billingAddress: d.billingAddress ?? null,
        openingBalance: String(d.openingBalance),
        priceLevel: d.priceLevel,
        creditLimit: d.creditLimit != null ? String(d.creditLimit) : null,
      },
    })
    if (updated.count > 0) {
      await postSource(tx, business.id, 'PARTY_OPEN', partyId)
      // Whether a supplier's GST can be claimed depends on its GSTIN, so its bills are posted again
      const [purchases, debitNotes] = await Promise.all([
        tx.purchase.findMany({ where: { partyId, businessId: business.id }, select: { id: true } }),
        tx.debitNote.findMany({ where: { partyId, businessId: business.id }, select: { id: true } }),
      ])
      await postSources(tx, business.id, 'PURCHASE', purchases.map((p) => p.id))
      await postSources(tx, business.id, 'DEBIT_NOTE', debitNotes.map((p) => p.id))
    }
    return updated
  })

  if (result.count === 0) {
    return actionError('That party no longer exists.')
  }

  await audit({
    businessId: business.id,
    userId,
    action: 'party.update',
    entity: 'Party',
    entityId: partyId,
    summary: `Edited party ${d.name}`,
  })

  revalidatePath('/parties')
  redirect('/parties')
}

export async function deletePartyAction(formData: FormData) {
  const { business, userId } = await requireOwnerBusiness()
  const partyId = formData.get('partyId') as string

  const [invoiceCount, purchaseCount, paymentCount, purchasePaymentCount, creditNoteCount, debitNoteCount, estimateCount] =
    await Promise.all([
      prisma.invoice.count({ where: { partyId, businessId: business.id } }),
      prisma.purchase.count({ where: { partyId, businessId: business.id } }),
      prisma.payment.count({ where: { partyId, businessId: business.id } }),
      prisma.purchasePayment.count({ where: { partyId, businessId: business.id } }),
      prisma.creditNote.count({ where: { partyId, businessId: business.id } }),
      prisma.debitNote.count({ where: { partyId, businessId: business.id } }),
      prisma.estimate.count({ where: { partyId, businessId: business.id } }),
    ])

  if (invoiceCount + purchaseCount + paymentCount + purchasePaymentCount + creditNoteCount + debitNoteCount + estimateCount > 0) {
    redirect(`/parties/${partyId}?error=has-invoices`)
  }

  await prisma.$transaction(async (tx) => {
    await tx.party.deleteMany({ where: { id: partyId, businessId: business.id } })
    await removeSource(tx, business.id, 'PARTY_OPEN', partyId)
  })
  await audit({
    businessId: business.id,
    userId,
    action: 'party.delete',
    entity: 'Party',
    entityId: partyId,
    summary: `Deleted a party`,
  })

  revalidatePath('/parties')
  redirect('/parties')
}

export type QuickPartyResult =
  | { ok: true; party: { id: string; name: string; phone: string | null; gstin: string | null; stateCode: string | null } }
  | { ok: false; error: string }

/** Create a party from inside another form (invoice, purchase, payment, POS) with a name and phone, and optionally a GSTIN and state. */
export async function quickCreatePartyAction(input: {
  name: string
  phone?: string
  gstin?: string
  stateCode?: string
  type: 'CUSTOMER' | 'SUPPLIER'
}): Promise<QuickPartyResult> {
  const { business, userId } = await requireBusiness()

  const gstinIn = (input.gstin ?? '').trim()
  // Blank strings for the fields the full party form always sends
  const parsed = partySchema.safeParse({
    type: input.type,
    name: input.name,
    phone: input.phone ?? '',
    email: '',
    // A GSTIN is checked exactly like the full party form does; its first two digits give the state
    gstin: gstinIn,
    stateCode: input.stateCode || (STATE_CODES.includes(stateCodeFromGstin(gstinIn)) ? stateCodeFromGstin(gstinIn) : ''),
    billingAddress: '',
  })
  if (!parsed.success) {
    return { ok: false, error: Object.values(fieldErrorsFrom(parsed.error))[0] ?? 'Check the details.' }
  }
  const d = parsed.data

  const party = await prisma.party.create({
    data: {
      businessId: business.id,
      type: d.type,
      name: d.name,
      phone: d.phone ?? null,
      gstin: d.gstin ?? null,
      stateCode: d.stateCode ?? null,
      openingBalance: '0',
    },
    select: { id: true, name: true, phone: true, gstin: true, stateCode: true },
  })

  await audit({
    businessId: business.id,
    userId,
    action: 'party.create',
    entity: 'Party',
    entityId: party.id,
    summary: `Added party ${party.name}`,
  })

  revalidatePath('/parties')
  return { ok: true, party }
}

export async function importPartiesAction(_prev: ImportState, formData: FormData): Promise<ImportState> {
  const { business, userId } = await requireBusiness()

  const file = formData.get('file')
  if (!(file instanceof File) || file.size === 0) return { status: 'error', message: 'Choose a file to import.' }
  if (file.size > MAX_IMPORT_BYTES) return { status: 'error', message: 'That file is over 1 MB. Split it into smaller files.' }
  if (!/\.(xlsx|xls|csv)$/i.test(file.name)) return { status: 'error', message: 'Upload an .xlsx, .xls or .csv file.' }

  let parsed
  try {
    parsed = parsePartySheet(Buffer.from(await file.arrayBuffer()))
  } catch (err) {
    return { status: 'error', message: err instanceof Error ? err.message : 'Could not read that file.' }
  }

  const skipped: SkippedRow[] = [...parsed.skipped]
  const existing = await prisma.party.findMany({ where: { businessId: business.id }, select: { name: true } })
  const seen = new Set(existing.map((p) => p.name.toLowerCase()))
  const toCreate = parsed.parties.filter(({ row, data }) => {
    const key = data.name.toLowerCase()
    if (seen.has(key)) {
      skipped.push({ row, name: data.name, reason: 'A party with this name already exists' })
      return false
    }
    seen.add(key)
    return true
  })

  await prisma.$transaction(async (tx) => {
  await tx.party.createMany({
    data: toCreate.map(({ data: d }) => ({
      businessId: business.id,
      type: d.type,
      name: d.name,
      phone: d.phone ?? null,
      email: d.email ?? null,
      gstin: d.gstin ?? null,
      stateCode: d.stateCode ?? null,
      billingAddress: d.billingAddress ?? null,
      openingBalance: String(d.openingBalance),
      priceLevel: d.priceLevel,
      creditLimit: d.creditLimit != null ? String(d.creditLimit) : null,
    })),
  })
  // createMany returns no ids: post the opening balances of the parties just added
  const withOpening = toCreate.filter(({ data: d }) => Number(d.openingBalance) !== 0).map(({ data: d }) => d.name)
  if (withOpening.length > 0) {
    const created = await tx.party.findMany({ where: { businessId: business.id, name: { in: withOpening } }, select: { id: true } })
    await postSources(tx, business.id, 'PARTY_OPEN', created.map((p) => p.id))
  }
  }, { timeout: 120_000 })

  await audit({
    businessId: business.id,
    userId,
    action: 'party.import',
    entity: 'Party',
    summary: `Imported ${toCreate.length} part${toCreate.length === 1 ? 'y' : 'ies'} from a file`,
  })

  revalidatePath('/parties')
  skipped.sort((a, b) => a.row - b.row)
  return { status: 'done', created: toCreate.length, skipped }
}
