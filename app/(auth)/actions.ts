'use server'

import { z } from 'zod'
import { signIn, hashPassword, AuthError } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { registrationOpen } from '@/lib/registration'
import { loginBlocked, recordLoginFailure } from '@/lib/login-limit'
import { type ActionState, actionError } from '@/lib/action-result'

const signUpSchema = z.object({
  name: z.string().trim().min(1, 'Enter your name').max(100),
  email: z.email().transform((v) => v.toLowerCase()),
  password: z.string().min(8).max(200),
})

const signInSchema = z.object({
  email: z.email(),
  password: z.string().min(1, 'Enter your password'),
})

export async function signUpAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  if (!(await registrationOpen())) {
    return actionError('Sign-up is closed. Ask the business owner to add you from Settings → Team.')
  }

  const raw = Object.fromEntries(formData)
  const parsed = signUpSchema.safeParse(raw)
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {}
    for (const issue of parsed.error.issues) {
      const path = issue.path.join('.') || '_form'
      if (!fieldErrors[path]) fieldErrors[path] = issue.message
    }
    return actionError('Please correct the highlighted fields.', fieldErrors)
  }

  const { name, email, password } = parsed.data

  const existing = await prisma.user.findUnique({ where: { email } })
  if (existing) {
    // Same wording whether or not the email exists, so sign-up can't be used to probe accounts
    return actionError('We could not create that account. If you already have one, sign in instead.')
  }

  const passwordHash = await hashPassword(password)
  await prisma.user.create({ data: { name, email, passwordHash } })

  await signIn('credentials', { email, password, redirectTo: '/onboarding' })
  return { status: 'idle' }
}

export async function signInAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const raw = Object.fromEntries(formData)
  const parsed = signInSchema.safeParse(raw)
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {}
    for (const issue of parsed.error.issues) {
      const path = issue.path.join('.') || '_form'
      if (!fieldErrors[path]) fieldErrors[path] = issue.message
    }
    return actionError('Please correct the highlighted fields.', fieldErrors)
  }

  const email = parsed.data.email.toLowerCase()
  if (await loginBlocked(email)) {
    return actionError('Too many login attempts. Try again in 15 minutes.')
  }

  try {
    await signIn('credentials', {
      email: parsed.data.email,
      password: parsed.data.password,
      redirectTo: '/dashboard',
    })
  } catch (err) {
    if (err instanceof AuthError) {
      await recordLoginFailure(email)
      return actionError('Those credentials did not match an account.')
    }
    throw err
  }

  return { status: 'idle' }
}

export async function signInWithGoogleAction() {
  await signIn('google', { redirectTo: '/dashboard' })
}
