'use server'

import { postSource, removeSource } from '@/lib/ledger'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { prisma } from '@/lib/db'
import { requireOwnerBusiness } from '@/lib/roles'
import { audit } from '@/lib/audit'
import { periodLockError } from '@/lib/period'
import { recalcInvoice } from '@/lib/recalc'
import { money } from '@/lib/gst'

/**
 * Move a customer's cheque along: received -> deposited -> cleared. A cheque only counts as
 * money in the bank once it clears. A bounced cheque is taken out of the books like a deleted
 * payment (the invoices it paid become due again) and the bounce is logged in Activity.
 */
export async function chequeStatusAction(formData: FormData) {
  const { business, userId } = await requireOwnerBusiness()
  const id = String(formData.get('paymentId'))
  const next = String(formData.get('status'))
  if (!['DEPOSITED', 'CLEARED', 'BOUNCED'].includes(next)) redirect('/cheques')

  const cheque = await prisma.payment.findFirst({
    where: { id, businessId: business.id, mode: 'CHEQUE' },
    include: { party: { select: { name: true } }, allocations: { select: { invoiceId: true } } },
  })
  if (!cheque || cheque.chequeStatus === 'CLEARED') redirect('/cheques')
  // Clearing and bouncing change the entry at the cheque's own date; depositing changes nothing in the books
  if (next !== 'DEPOSITED' && periodLockError(business, cheque.date)) redirect('/cheques?error=period-locked')

  const who = cheque.party?.name ?? 'a walk-in customer'
  const label = `${cheque.reference ? `cheque ${cheque.reference}` : 'cheque'} of ₹${money(cheque.amount).toFixed(2)} from ${who}`

  if (next === 'BOUNCED') {
    const invoiceIds = [...new Set(cheque.allocations.map((a) => a.invoiceId))]
    await prisma.$transaction(async (tx) => {
      await tx.payment.delete({ where: { id } }) // allocations go with it
      await removeSource(tx, business.id, 'PAYMENT', id)
      for (const invoiceId of invoiceIds) await recalcInvoice(tx, invoiceId)
    })
    await audit({
      businessId: business.id,
      userId,
      action: 'cheque.bounced',
      entity: 'Payment',
      entityId: id,
      summary: `Bounced ${label}; ${invoiceIds.length} invoice${invoiceIds.length === 1 ? '' : 's'} due again`,
    })
    revalidatePath('/cheques')
    revalidatePath('/payments')
    revalidatePath('/receivables')
    redirect('/cheques?success=cheque-bounced')
  }

  await prisma.$transaction(async (tx) => {
    await tx.payment.update({ where: { id }, data: { chequeStatus: next as 'DEPOSITED' | 'CLEARED' } })
    await postSource(tx, business.id, 'PAYMENT', id) // a cleared cheque moves from cheques in hand into the bank
  })
  await audit({
    businessId: business.id,
    userId,
    action: next === 'CLEARED' ? 'cheque.cleared' : 'cheque.deposited',
    entity: 'Payment',
    entityId: id,
    summary: `${next === 'CLEARED' ? 'Cleared' : 'Deposited'} ${label}`,
  })
  revalidatePath('/cheques')
  revalidatePath('/accounts')
  redirect(`/cheques?success=cheque-${next.toLowerCase()}`)
}

/**
 * A cheque we gave a supplier has cleared the bank. Until then the bill is settled but the money is
 * still in the bank; clearing moves it out of "cheques issued" and out of the account.
 */
export async function issuedChequeClearedAction(formData: FormData) {
  const { business, userId } = await requireOwnerBusiness()
  const id = String(formData.get('paymentId'))

  const cheque = await prisma.purchasePayment.findFirst({
    where: { id, businessId: business.id, mode: 'CHEQUE', chequeStatus: 'ISSUED' },
    include: { party: { select: { name: true } } },
  })
  if (!cheque) redirect('/cheques')
  if (periodLockError(business, cheque.date)) redirect('/cheques?error=period-locked')

  await prisma.$transaction(async (tx) => {
    await tx.purchasePayment.update({ where: { id }, data: { chequeStatus: 'CLEARED' } })
    await postSource(tx, business.id, 'PURCHASE_PAYMENT', id)
  })
  await audit({
    businessId: business.id,
    userId,
    action: 'cheque.issued.cleared',
    entity: 'PurchasePayment',
    entityId: id,
    summary: `Cheque ${cheque.reference ?? ''} of ₹${money(cheque.amount).toFixed(2)} to ${cheque.party.name} cleared`.replace('  ', ' '),
  })
  revalidatePath('/cheques')
  revalidatePath('/accounts')
  redirect('/cheques?success=issued-cheque-cleared')
}
