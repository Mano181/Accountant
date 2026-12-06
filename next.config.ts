import type { NextConfig } from "next"
import withSerwistInit from "@serwist/next"

const securityHeaders = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=()' },
  {
    key: 'Strict-Transport-Security',
    value: 'max-age=63072000; includeSubDomains; preload',
  },
  {
    key: 'Content-Security-Policy',
    value: [
      "default-src 'self'",
      `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ''}`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self'",
      "connect-src 'self'",
      "frame-src 'self' blob:",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join('; '),
  },
]

const nextConfig: NextConfig = {
  output: 'standalone',
  // The Vyapar import uploads two reports (up to 5 MB each) or one backup (up to 10 MB) in one Server Action call
  experimental: { serverActions: { bodySizeLimit: '11mb' } },
  // sql.js (SQLite as wasm, reads Vyapar backups) loads its .wasm by path, so it stays a plain node_modules package
  serverExternalPackages: ['sql.js'],
  outputFileTracingIncludes: {
    '/settings/vyapar-import': ['./node_modules/sql.js/dist/sql-wasm.wasm'],
    '/api/invoices/[id]/pdf': ['./node_modules/pdfkit/**/*', './assets/fonts/**/*'],
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: securityHeaders,
      },
    ]
  },
}

const withSerwist = withSerwistInit({
  swSrc: 'app/sw.ts',
  swDest: 'public/sw.js',
  reloadOnOnline: true,
  disable: process.env.NODE_ENV === 'development',
})

export default withSerwist(nextConfig)
