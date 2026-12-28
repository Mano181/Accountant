'use client'

import { useEffect, useState } from 'react'
import { Moon, Sun, AlignJustify, AlignCenter } from 'lucide-react'

export function ThemeToggle() {
  const [dark, setDark] = useState(false)
  const [compact, setCompact] = useState(false)
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    setDark(document.documentElement.classList.contains('dark'))
    setCompact(document.documentElement.classList.contains('compact'))
    setMounted(true)
  }, [])

  function toggleDark() {
    const next = !dark
    setDark(next)
    document.documentElement.classList.toggle('dark', next)
    document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', next ? '#1a1d24' : '#ffffff'))
    try { localStorage.setItem('theme', next ? 'dark' : 'light') } catch {}
  }

  function toggleCompact() {
    const next = !compact
    setCompact(next)
    document.documentElement.classList.toggle('compact', next)
    try { localStorage.setItem('density', next ? 'compact' : 'comfortable') } catch {}
  }

  if (!mounted) return <div className="w-8 sm:w-[68px]" />

  return (
    <div className="flex items-center gap-1">
      <button
        onClick={toggleCompact}
        title={compact ? 'Comfortable density' : 'Compact density'}
        aria-label={compact ? 'Comfortable density' : 'Compact density'}
        className="hidden h-8 w-8 items-center justify-center rounded-md text-muted hover:bg-canvas hover:text-ink sm:flex"
      >
        {compact ? <AlignJustify className="h-4 w-4" /> : <AlignCenter className="h-4 w-4" />}
      </button>
      <button
        onClick={toggleDark}
        title={dark ? 'Light mode' : 'Dark mode'}
        aria-label={dark ? 'Light mode' : 'Dark mode'}
        className="flex h-8 w-8 items-center justify-center rounded-md text-muted hover:bg-canvas hover:text-ink"
      >
        {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
      </button>
    </div>
  )
}
