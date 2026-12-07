'use client'

import { useState, useTransition } from 'react'
import { checkHistoryAction, type HistoryCheckState } from '../history-actions'
import { Button, Card, CardHeader, Field, FormError } from '@/components/ui'
import { ReconcileReport } from '../reconcile-report'

export function CheckForm() {
  const [pending, start] = useTransition()
  const [file, setFile] = useState<File | null>(null)
  const [state, setState] = useState<HistoryCheckState>({ status: 'idle' })

  function run() {
    if (!file) return
    const fd = new FormData()
    fd.set('backupFile', file)
    start(async () => setState(await checkHistoryAction({ status: 'idle' }, fd)))
  }

  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader title="Compare with the backup" description="Choose the same .vyb file you imported. It is read and compared, nothing is changed or saved." />
        <div className="grid gap-4 p-4">
          <Field label="Vyapar backup file (.vyb)" htmlFor="checkFile">
            <input id="checkFile" type="file" accept=".vyb,.vyp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="block w-full text-sm" />
          </Field>
          <div className="flex items-center justify-between gap-3">
            <FormError message={state.status === 'error' ? state.message : undefined} />
            <Button type="button" onClick={run} disabled={pending || !file}>{pending ? 'Comparing…' : 'Compare'}</Button>
          </div>
        </div>
      </Card>
      {state.status === 'done' && state.report && <ReconcileReport report={state.report} />}
    </div>
  )
}
