'use server'

import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { currentUserId } from '@/lib/auth'
import { createBusinessForOwner } from '@/lib/business-create'
import { businessSchema } from '@/lib/schemas/business'
import { ACTIVE_BUSINESS_COOKIE } from '@/lib/tenant'
import { type ActionState, actionError, fieldErrorsFrom } from '@/lib/action-result'

export async function createBusinessAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const userId = await currentUserId()
  if (!userId) redirect('/sign-in')

  const raw = Object.fromEntries(formData)
  const parsed = businessSchema.safeParse(raw)
  if (!parsed.success) {
    return actionError(
      'Please correct the highlighted fields.',
      fieldErrorsFrom(parsed.error),
    )
  }

  const d = parsed.data

  const business = await createBusinessForOwner(userId, d)

  const jar = await cookies()
  jar.set(ACTIVE_BUSINESS_COOKIE, business.id, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 365,
  })

  redirect('/dashboard')
}
