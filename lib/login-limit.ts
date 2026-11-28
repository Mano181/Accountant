import { headers } from 'next/headers'
import { prisma } from './db'

const WINDOW_MS = 15 * 60 * 1000
const MAX_PER_EMAIL = 5
const MAX_PER_IP = 20

async function clientIp(): Promise<string | null> {
  try {
    const h = await headers()
    return h.get('x-forwarded-for')?.split(',')[0]?.trim() || h.get('x-real-ip') || null
  } catch {
    return null
  }
}

/** True when this email or this IP has had too many failed sign-ins in the last 15 minutes. */
export async function loginBlocked(email: string): Promise<boolean> {
  const since = new Date(Date.now() - WINDOW_MS)
  const ip = await clientIp()
  const [byEmail, byIp] = await Promise.all([
    prisma.loginAttempt.count({ where: { key: email, createdAt: { gte: since } } }),
    ip ? prisma.loginAttempt.count({ where: { key: `ip:${ip}`, createdAt: { gte: since } } }) : 0,
  ])
  return byEmail >= MAX_PER_EMAIL || byIp >= MAX_PER_IP
}

/** Record a failed sign-in (and drop rows older than a day). */
export async function recordLoginFailure(email: string): Promise<void> {
  const ip = await clientIp()
  await prisma.loginAttempt.createMany({
    data: [{ key: email }, ...(ip ? [{ key: `ip:${ip}` }] : [])],
  })
  await prisma.loginAttempt.deleteMany({
    where: { createdAt: { lt: new Date(Date.now() - 24 * 60 * 60 * 1000) } },
  })
}

/** A successful sign-in clears that email's failures. */
export async function clearLoginFailures(email: string): Promise<void> {
  await prisma.loginAttempt.deleteMany({ where: { key: email } })
}
