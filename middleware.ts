import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { getToken } from 'next-auth/jwt'

export async function middleware(req: NextRequest) {
  // Over HTTPS Auth.js names the cookie __Secure-authjs.session-token; getToken only looks for that name
  // when told so (behind a proxy the request itself looks like plain http).
  const secureCookie = (process.env.AUTH_URL ?? '').startsWith('https://')
  const token = await getToken({ req, secret: process.env.AUTH_SECRET, secureCookie })
  if (!token) {
    return NextResponse.redirect(new URL('/sign-in', req.url))
  }
  return NextResponse.next()
}

export const config = {
  matcher: [
    '/((?!sign-in|sign-up|api/auth|api/health|offline|sw\\.js|manifest\\.json|icons/|_next|favicon\\.ico|.*\\.png$).*)',
  ],
}
