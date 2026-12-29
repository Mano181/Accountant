import type { Metadata, Viewport } from 'next'
import { IBM_Plex_Sans, IBM_Plex_Mono } from 'next/font/google'
import { KeepInputOnError } from '@/components/keep-input-on-error'
import './globals.css'

// latin-ext carries the rupee sign.
const plexSans = IBM_Plex_Sans({
  variable: '--font-plex-sans',
  subsets: ['latin', 'latin-ext'],
  weight: ['400', '500', '600', '700'],
})

const plexMono = IBM_Plex_Mono({
  variable: '--font-plex-mono',
  subsets: ['latin', 'latin-ext'],
  weight: ['400', '500'],
})

export const metadata: Metadata = {
  title: 'Accountant — GST billing for small business',
  manifest: '/manifest.json',
  icons: { icon: '/icons/icon-192.png', apple: '/icons/apple-touch-icon.png' },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'Accountant',
  },
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#1a1d24' },
  ],
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html
      lang="en"
      className={`${plexSans.variable} ${plexMono.variable} h-full antialiased`}
    >
      <head>
        {/* Apply theme/density before first paint to prevent flash */}
        <script dangerouslySetInnerHTML={{ __html: `(function(){try{var d=localStorage.getItem('theme')==='dark',c=localStorage.getItem('density')==='compact';if(d)document.documentElement.classList.add('dark');if(localStorage.getItem('theme')){var m=document.querySelectorAll('meta[name="theme-color"]');for(var i=0;i<m.length;i++)m[i].setAttribute('content',d?'#1a1d24':'#ffffff');}if(c)document.documentElement.classList.add('compact');}catch(e){}})()` }} />
      </head>
      <body className="font-sans min-h-full flex flex-col">
        {children}
        <KeepInputOnError />
      </body>
    </html>
  )
}
