'use server'

import { z } from 'zod'
import { signIn, hashPassword, AuthError } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { type ActionState, actionError } from '@/lib/action-result'

// In-memory rate limiter for sign-in (resets on cold start — acceptable for single business)
const loginAttempts = new Map<string, { count: number; resetAt: number }>()
const MAX_ATTEMPTS = 5
const WINDOW_MS = 15 * 60 * 1000 // 15 minutes

function checkLoginRate(email: string): boolean {
  const now = Date.now()
  const entry = loginAttempts.get(email)
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(email, { count: 1, resetAt: now + WINDOW_MS })
    return true
  }
  if (entry.count >= MAX_ATTEMPTS) return false
  entry.count++
  return true
}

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
    return actionError('That email is already registered.', {
      email: 'An account with this email already exists',
    })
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

  if (!checkLoginRate(parsed.data.email.toLowerCase())) {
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
      return actionError('Those credentials did not match an account.')
    }
    throw err
  }

  return { status: 'idle' }
}

export async function signInWithGoogleAction() {
  await signIn('google', { redirectTo: '/dashboard' })
}
