'use server'

import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { signOut } from '@/lib/auth'
import { ACTIVE_BUSINESS_COOKIE } from '@/lib/tenant'
import { prisma } from '@/lib/db'
import { currentUserId } from '@/lib/auth'

export async function switchBusinessAction(formData: FormData) {
  const userId = await currentUserId()
  if (!userId) redirect('/sign-in')

  const businessId = formData.get('businessId') as string

  const membership = await prisma.membership.findUnique({
    where: { userId_businessId: { userId, businessId } },
  })

  if (!membership) redirect('/dashboard')

  const jar = await cookies()
  jar.set(ACTIVE_BUSINESS_COOKIE, businessId, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 365,
  })

  redirect('/dashboard')
}

export async function signOutAction() {
  const jar = await cookies()
  jar.delete(ACTIVE_BUSINESS_COOKIE)
  await signOut({ redirectTo: '/sign-in' })
}
