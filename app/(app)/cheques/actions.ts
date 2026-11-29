'use server'

import { postSource, removeSource } from '@/lib/ledger'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { prisma } from '@/lib/db'
import { requireOwnerBusiness } from '@/lib/roles'
import { audit } from '@/lib/audit'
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
