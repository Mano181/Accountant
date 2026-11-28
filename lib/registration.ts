import { prisma } from './db'

/**
 * Public sign-up is open only until the first owner exists. After that, staff are added by an
 * owner from Settings → Team. Set REGISTRATION_ENABLED=true to allow open sign-up again.
 */
export async function registrationOpen(): Promise<boolean> {
  if (process.env.REGISTRATION_ENABLED === 'true') return true
  return (await prisma.user.count()) === 0
}
