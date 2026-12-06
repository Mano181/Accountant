'use server'

import { revalidatePath } from 'next/cache'
import { requireOwnerBusiness } from '@/lib/roles'
import { prisma } from '@/lib/db'
import { audit } from '@/lib/audit'
import { checkPrintImage } from '@/lib/image-validate'
import { invoicePrintSchema } from '@/lib/schemas/invoice-print'
import { type ActionState, actionError, parseForm } from '@/lib/action-result'

const KINDS = { logo: 'LOGO', signature: 'SIGNATURE' } as const
const kindOf = (v: FormDataEntryValue | null) => (v === 'logo' || v === 'signature' ? KINDS[v] : null)

export async function saveInvoicePrintAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { business, userId } = await requireOwnerBusiness()
  const parsed = parseForm(invoicePrintSchema, formData)
  if (!parsed.ok) return parsed.state
  const d = parsed.data

  await prisma.business.updateMany({
    where: { id: business.id },
    data: {
      invoiceTheme: d.invoiceTheme,
      invoicePaper: d.invoicePaper,
      invoiceAccent: d.invoiceAccent,
      printShowHsn: d.printShowHsn,
      printShowDiscount: d.printShowDiscount,
      printShowUnit: d.printShowUnit,
      printShowSignature: d.printShowSignature,
      printShowBank: d.printShowBank,
      termsAndConditions: d.termsAndConditions ?? null,
    },
  })
  await audit({
    businessId: business.id,
    userId,
    action: 'settings.invoice-print',
    entity: 'Business',
    entityId: business.id,
    summary: `Changed invoice print settings (${d.invoiceTheme.toLowerCase()} theme, ${d.invoicePaper})`,
  })
  revalidatePath('/settings/invoice-print')
  return { status: 'success', message: 'Invoice print settings saved.' }
}

export async function uploadPrintAssetAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { business, userId } = await requireOwnerBusiness()
  const kind = kindOf(formData.get('kind'))
  if (!kind) return actionError('Unknown image type.')
  const file = formData.get('file')
  if (!(file instanceof File) || file.size === 0) return actionError('Choose an image file.')

  const bytes = new Uint8Array(await file.arrayBuffer())
  const checked = checkPrintImage(bytes)
  if (!checked.ok) return actionError(checked.error)

  await prisma.businessAsset.upsert({
    where: { businessId_kind: { businessId: business.id, kind } },
    create: { businessId: business.id, kind, mime: checked.mime, data: bytes },
    update: { mime: checked.mime, data: bytes },
  })
  await audit({
    businessId: business.id,
    userId,
    action: 'settings.print-image',
    entity: 'Business',
    entityId: business.id,
    summary: `Uploaded the ${kind.toLowerCase()} image for printed documents`,
  })
  revalidatePath('/settings/invoice-print')
  return { status: 'success', message: `${kind === 'LOGO' ? 'Logo' : 'Signature'} saved.` }
}

export async function removePrintAssetAction(formData: FormData): Promise<void> {
  const { business, userId } = await requireOwnerBusiness()
  const kind = kindOf(formData.get('kind'))
  if (!kind) return

  const { count } = await prisma.businessAsset.deleteMany({ where: { businessId: business.id, kind } })
  if (count > 0) {
    await audit({
      businessId: business.id,
      userId,
      action: 'settings.print-image',
      entity: 'Business',
      entityId: business.id,
      summary: `Removed the ${kind.toLowerCase()} image from printed documents`,
    })
  }
  revalidatePath('/settings/invoice-print')
}
