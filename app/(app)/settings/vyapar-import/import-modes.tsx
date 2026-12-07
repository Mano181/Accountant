'use client'

import { useState, type ReactNode } from 'react'
import { Button } from '@/components/ui'

/** The page's two ways in: the original opening-balance import, and the full-history import. */
export function ImportModes({ opening, history }: { opening: ReactNode; history: ReactNode }) {
  const [mode, setMode] = useState<'opening' | 'history'>('opening')
  return (
    <div className="grid gap-6">
      <div role="group" aria-label="Import mode" className="flex flex-wrap gap-2">
        <Button type="button" variant={mode === 'opening' ? 'primary' : 'secondary'} aria-pressed={mode === 'opening'} onClick={() => setMode('opening')}>Opening balances only</Button>
        <Button type="button" variant={mode === 'history' ? 'primary' : 'secondary'} aria-pressed={mode === 'history'} onClick={() => setMode('history')}>Full history (invoices, purchases, payments…)</Button>
      </div>
      <div hidden={mode !== 'opening'}>{opening}</div>
      <div hidden={mode !== 'history'}>{history}</div>
    </div>
  )
}
