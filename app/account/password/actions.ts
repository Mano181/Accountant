'use server'

import { redirect } from 'next/navigation'
import { z } from 'zod'
import bcrypt from 'bcryptjs'
import { currentUser, hashPassword } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { type ActionState, actionError, fieldErrorsFrom } from '@/lib/action-result'

const schema = z
  .object({
    current: z.string().min(1, 'Enter your current password'),
    next: z.string().min(8, 'Use at least 8 characters').max(200),
    confirm: z.string(),
  })
  .refine((v) => v.next === v.confirm, { path: ['confirm'], message: 'The passwords do not match' })
  .refine((v) => v.next !== v.current, { path: ['next'], message: 'Choose a different password' })

export async function changePasswordAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await currentUser()
  if (!user) redirect('/sign-in')

  const parsed = schema.safeParse(Object.fromEntries(formData))
  if (!parsed.success) {
    return actionError('Please correct the highlighted fields.', fieldErrorsFrom(parsed.error))
  }

  const row = await prisma.user.findUnique({ where: { id: user.id }, select: { passwordHash: true } })
  if (!row?.passwordHash || !(await bcrypt.compare(parsed.data.current, row.passwordHash))) {
    return actionError('That is not your current password.', { current: 'Incorrect password' })
  }

  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: await hashPassword(parsed.data.next), mustChangePassword: false },
  })

  redirect('/dashboard')
}
