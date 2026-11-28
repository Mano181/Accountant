import NextAuth from 'next-auth'
export { AuthError } from 'next-auth'
import Credentials from 'next-auth/providers/credentials'
import Google from 'next-auth/providers/google'
import { PrismaAdapter } from '@auth/prisma-adapter'
import bcrypt from 'bcryptjs'
import { z } from 'zod'
import { prisma } from './db'
import { clearLoginFailures } from './login-limit'

export const googleEnabled = Boolean(
  process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET,
)

const providers = [
  Credentials({
    credentials: {
      email: {},
      password: {},
    },
    async authorize(credentials) {
      const schema = z.object({
        email: z.email(),
        password: z.string().min(8),
      })
      const parsed = schema.safeParse(credentials)
      if (!parsed.success) return null

      const { email, password } = parsed.data
      const user = await prisma.user.findUnique({
        where: { email: email.toLowerCase() },
      })

      if (!user || !user.passwordHash) return null

      const valid = await bcrypt.compare(password, user.passwordHash)
      if (!valid) return null

      await clearLoginFailures(user.email)

      return {
        id: user.id,
        email: user.email,
        name: user.name,
        image: user.image,
      }
    },
  }),
  ...(googleEnabled
    ? [
        Google({}),
      ]
    : []),
]

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter: PrismaAdapter(prisma),
  session: { strategy: 'jwt' },
  pages: {
    signIn: '/sign-in',
  },
  providers,
  callbacks: {
    jwt({ token, user }) {
      if (user?.id) {
        token.sub = user.id
      }
      return token
    },
    session({ session, token }) {
      if (token.sub) {
        session.user.id = token.sub
      }
      return session
    },
  },
})

/**
 * The signed-in user, only if that user still exists. A JWT outlives the database it was
 * issued for (a reset or switched DB), and trusting it alone would crash on foreign keys.
 */
export async function currentUser() {
  const session = await auth()
  const id = session?.user?.id
  if (!id) return undefined
  const user = await prisma.user.findUnique({
    where: { id },
    select: { id: true, name: true, email: true, mustChangePassword: true },
  })
  return user ?? undefined
}

export async function currentUserId(): Promise<string | undefined> {
  return (await currentUser())?.id
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 12)
}
