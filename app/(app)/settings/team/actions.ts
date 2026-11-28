'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { requireOwnerBusiness } from '@/lib/roles'
import { hashPassword } from '@/lib/auth'
import { audit } from '@/lib/audit'
import { type ActionState, actionError, fieldErrorsFrom } from '@/lib/action-result'
import { dateField } from '@/lib/schemas/common'

const addStaffSchema = z.object({
  name: z.string().trim().min(1, 'Enter a name').max(100),
  email: z.email('Enter a valid email').transform((v) => v.toLowerCase()),
  password: z.string().min(8, 'Use at least 8 characters').max(200),
})

/** Add a staff member. New people get the temporary password and must change it on first sign-in. */
export async function addStaffAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { business, userId } = await requireOwnerBusiness()

  const parsed = addStaffSchema.safeParse(Object.fromEntries(formData))
  if (!parsed.success) {
    return actionError('Please correct the highlighted fields.', fieldErrorsFrom(parsed.error))
  }
  const { name, email, password } = parsed.data

  const existing = await prisma.user.findUnique({ where: { email } })
  if (existing) {
    const already = await prisma.membership.findUnique({
      where: { userId_businessId: { userId: existing.id, businessId: business.id } },
    })
    if (already) return actionError('That person is already on this business.', { email: 'Already a member' })
    // An existing account keeps its own password
    await prisma.membership.create({ data: { userId: existing.id, businessId: business.id, role: 'STAFF' } })
  } else {
    await prisma.user.create({
      data: {
        name,
        email,
        passwordHash: await hashPassword(password),
        mustChangePassword: true,
        memberships: { create: { businessId: business.id, role: 'STAFF' } },
      },
    })
  }

  await audit({
    businessId: business.id,
    userId,
    action: 'staff.add',
    entity: 'User',
    summary: `Added ${name} (${email}) as staff`,
  })

  revalidatePath('/settings/team')
  return { status: 'success', message: `${name} can now sign in with the temporary password.` }
}

export async function resetStaffPasswordAction(formData: FormData) {
  const { business, userId } = await requireOwnerBusiness()
  const membershipId = String(formData.get('membershipId'))
  const password = String(formData.get('password') ?? '')
  if (password.length < 8) redirect('/settings/team?error=short-password')

  const m = await prisma.membership.findFirst({
    where: { id: membershipId, businessId: business.id, role: 'STAFF' },
    include: { user: { select: { id: true, email: true } } },
  })
  if (!m) redirect('/settings/team')

  await prisma.user.update({
    where: { id: m.user.id },
    data: { passwordHash: await hashPassword(password), mustChangePassword: true },
  })
  await audit({
    businessId: business.id,
    userId,
    action: 'staff.reset-password',
    entity: 'User',
    entityId: m.user.id,
    summary: `Reset the password for ${m.user.email}`,
  })
  redirect('/settings/team?success=staff-reset')
}

export async function removeStaffAction(formData: FormData) {
  const { business, userId } = await requireOwnerBusiness()
  const membershipId = String(formData.get('membershipId'))

  const m = await prisma.membership.findFirst({
    where: { id: membershipId, businessId: business.id, role: 'STAFF' },
    include: { user: { select: { email: true } } },
  })
  if (!m) redirect('/settings/team')

  await prisma.membership.delete({ where: { id: m.id } })
  await audit({
    businessId: business.id,
    userId,
    action: 'staff.remove',
    entity: 'User',
    entityId: m.userId,
    summary: `Removed ${m.user.email} from the business`,
  })
  revalidatePath('/settings/team')
  redirect('/settings/team?success=staff-removed')
}

/** Lock (or unlock, with a blank date) the books through a date. */
export async function setBooksLockAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { business, userId } = await requireOwnerBusiness()

  const raw = String(formData.get('lockedThrough') ?? '').trim()
  let lockedThrough: Date | null = null
  if (raw) {
    const parsed = dateField('Lock date').safeParse(raw)
    if (!parsed.success) return actionError('Enter a valid date.', { lockedThrough: 'Enter a valid date' })
    lockedThrough = parsed.data
  }

  await prisma.business.update({ where: { id: business.id }, data: { lockedThrough } })
  await audit({
    businessId: business.id,
    userId,
    action: 'books.lock',
    entity: 'Business',
    entityId: business.id,
    summary: lockedThrough
      ? `Locked the books through ${lockedThrough.toISOString().slice(0, 10)}`
      : 'Unlocked the books',
  })

  revalidatePath('/', 'layout')
  return { status: 'success', message: lockedThrough ? 'Books locked.' : 'Books unlocked.' }
}
