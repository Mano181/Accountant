'use client'

import Link from 'next/link'
import { useEffect, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import {
  historyFinishAction, historyStepAction, previewHistoryAction, startHistoryImportAction,
  type HistoryFinishState, type HistoryPreviewState,
} from './history-actions'
import { Badge, Button, Card, CardHeader, Field, FormError, Input, Select, Table, Td, Th } from '@/components/ui'
import { GST_STATES } from '@/lib/states'
import { ISSUE_INFO } from '@/lib/vyapar-history-view'
import { ReconcileReport } from './reconcile-report'
import type { StepResult } from '@/lib/vyapar-history-run'

const box = 'h-4 w-4 accent-brand'
const inr = (s: string) => `₹${Number(s).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const MAX_STEPS = 400

type Stage = 'idle' | 'running' | 'failed' | 'finishing' | 'done'

export function HistoryImport() {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<HistoryPreviewState>({ status: 'idle' })
  const [target, setTarget] = useState<'new' | 'existing'>('new')
  const [name, setName] = useState('')
  const [stateCode, setStateCode] = useState('')
  const [existingId, setExistingId] = useState('')
  const [spread, setSpread] = useState(true)
  const [nonGst, setNonGst] = useState(true)
  const [reval, setReval] = useState(true)
  const [confirmed, setConfirmed] = useState(false)

  const [stage, setStage] = useState<Stage>('idle')
  const [error, setError] = useState<string | undefined>()
  const [business, setBusiness] = useState<{ id: string; name: string; created: boolean } | null>(null)
  const [progress, setProgress] = useState<StepResult['progress']>(null)
  const [finish, setFinish] = useState<HistoryFinishState>({ status: 'idle' })
  const busy = useRef(false)

  // Leaving the page mid-run is safe (it resumes) but the file has to be chosen again, so ask first
  useEffect(() => {
    if (stage !== 'running' && stage !== 'finishing') return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [stage])

  const body = (extra: Record<string, string> = {}) => {
    const fd = new FormData()
    if (file) fd.set('backupFile', file)
    fd.set('spread', spread ? '1' : '0')
    fd.set('nonGst', nonGst ? '1' : '0')
    fd.set('reval', reval ? '1' : '0')
    for (const [k, v] of Object.entries(extra)) fd.set(k, v)
    return fd
  }

  function read() {
    setError(undefined)
    start(async () => {
      const p = await previewHistoryAction({ status: 'idle' }, body())
      setPreview(p)
      if (p.status === 'preview' && p.preview) {
        setName(p.preview.firmName)
        setStateCode(p.preview.suggestedState)
        const choices = [...(p.unfinished ?? []), ...(p.emptyBusinesses ?? [])]
        setExistingId(choices[0]?.id ?? '')
        setTarget((p.unfinished ?? []).length > 0 ? 'existing' : 'new')
      }
    })
  }

  /** Steps until the server says imported, then reconcile and switch the active business. Safe to call again after a failure. */
  async function drive(id: string, label: string, created: boolean) {
    if (busy.current) return
    busy.current = true
    setBusiness({ id, name: label, created })
    setStage('running')
    setError(undefined)
    try {
      let imported = false
      for (let i = 0; i < MAX_STEPS && !imported; i++) {
        const r = await historyStepAction({ status: 'idle' }, body({ businessId: id }))
        if (r.status === 'error') { setError(r.message); setStage('failed'); return }
        if (r.progress) setProgress(r.progress)
        imported = r.status === 'imported'
      }
      if (!imported) { setError('The import is taking longer than expected. Press Resume to continue.'); setStage('failed'); return }
      setStage('finishing')
      const f = await historyFinishAction({ status: 'idle' }, body({ businessId: id }))
      setFinish(f)
      if (f.status === 'error') { setError(f.message); setStage('failed'); return }
      setStage('done')
      router.refresh()
    } catch {
      setError('The connection to the server was lost.')
      setStage('failed')
    } finally {
      busy.current = false
    }
  }

  async function begin() {
    setError(undefined)
    const r = await (async () => {
      const fd = body({ target, name, stateCode, businessId: existingId, confirm: confirmed ? '1' : '0' })
      return startHistoryImportAction({ status: 'idle' }, fd)
    })()
    if (r.status !== 'started' || !r.businessId) { setError(r.message); return }
    await drive(r.businessId, r.businessName ?? name, target === 'new')
  }

  const p = preview.preview
  const choices = [...(preview.unfinished ?? []).map((b) => ({ ...b, tag: ' (unfinished import: resume)' })), ...(preview.emptyBusinesses ?? []).map((b) => ({ ...b, tag: ' (empty)' }))]
  const running = stage === 'running' || stage === 'finishing'
  const canBegin = !!p && confirmed && !running && stage !== 'done' && (target === 'new' ? !!stateCode && name.trim() !== '' : existingId !== '')

  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader title="1. Choose the backup" description="Vyapar → Settings → Backup/Restore → Create backup, then pick the .vyb file here. It is read and never stored." />
        <div className="grid gap-4 p-4">
          <Field label="Vyapar backup file (.vyb)" htmlFor="historyFile" hint="Up to 10 MB.">
            <input id="historyFile" type="file" accept=".vyb,.vyp" disabled={running} onChange={(e) => { setFile(e.target.files?.[0] ?? null); setPreview({ status: 'idle' }) }} className="block w-full text-sm" />
          </Field>
          <div className="flex items-center justify-between gap-3">
            <FormError message={preview.status === 'error' ? preview.message : undefined} />
            <Button type="button" onClick={read} disabled={pending || !file || running}>{pending ? 'Reading…' : 'Read the file'}</Button>
          </div>
        </div>
      </Card>

      {p && (
        <>
          <Card>
            <CardHeader title="2. What is in the backup" description="Nothing is saved yet." />
            <div className="grid gap-3 p-4 text-sm">
              <p><b>{p.firmName || 'Vyapar backup'}</b>{p.rangeFrom && p.rangeTo && <>, transactions from {p.rangeFrom} to {p.rangeTo}</>}.</p>
              {p.daysOld != null && p.daysOld > 7 && (
                <p className="text-warning">The last entry in this backup is {p.daysOld} days old. Anything entered in Vyapar since is missing; take a fresh backup on the day you switch.</p>
              )}
              <p>Parties: {p.parties.customers} customers, {p.parties.suppliers} suppliers, {p.parties.both} both. Items: {p.items.count} (Vyapar stock value {inr(p.items.stockValue)}){p.items.skipped > 0 && `, ${p.items.skipped} skipped`}.</p>
            </div>
            <Table>
              <thead><tr><Th>What</Th><Th numeric>Count</Th><Th numeric>Amount</Th></tr></thead>
              <tbody>
                {p.rows.filter((r) => r.count > 0).map((r) => (
                  <tr key={r.key}><Td>{r.label}</Td><Td numeric>{r.count.toLocaleString('en-IN')}</Td><Td numeric>{r.total === null ? '—' : inr(r.total)}</Td></tr>
                ))}
              </tbody>
            </Table>
          </Card>

          {p.issues.length > 0 && (
            <Card>
              <CardHeader title="Things that cannot be carried over exactly" description="Totals always match Vyapar. These are about how a document is stored." />
              <ul className="grid gap-3 p-4 text-sm">
                {p.issues.map((i) => {
                  const info = ISSUE_INFO[i.code]
                  return (
                    <li key={i.code}>
                      <b>{info?.title ?? i.code}</b> <Badge tone={info?.confirm ? 'warning' : 'neutral'}>{i.count.toLocaleString('en-IN')}{i.amount ? `, ${inr(i.amount)}` : ''}</Badge>
                      {info && <span className="block text-muted">{info.text}</span>}
                    </li>
                  )
                })}
              </ul>
            </Card>
          )}

          <Card>
            <CardHeader title="Your three decisions" description="Already set the way you chose; change one only if you have changed your mind." />
            <div className="grid gap-3 p-4 text-sm">
              <label className="flex items-start gap-2"><input type="checkbox" className={`${box} mt-0.5`} checked={spread} disabled={running} onChange={(e) => setSpread(e.target.checked)} />
                <span><b>Spread unused advances over each party&apos;s oldest open bills.</b> Payment links are imported as Vyapar has them; leftover advances then settle the oldest bills first. Party totals do not change, only which invoices show as paid. Off: advances stay unallocated.</span></label>
              <label className="flex items-start gap-2"><input type="checkbox" className={`${box} mt-0.5`} checked={nonGst} disabled={running} onChange={(e) => setNonGst(e.target.checked)} />
                <span><b>Sales with no tax become non-GST bills</b> ({p.zeroTaxSales.toLocaleString('en-IN')} of {p.rows.find((r) => r.key === 'sales')?.count.toLocaleString('en-IN') ?? 0} sales); the rest are GST invoices. Off: every sale is a GST invoice, with 0% tax where Vyapar had none. Confirm the classification with your CA.</span></label>
              <label className="flex items-start gap-2"><input type="checkbox" className={`${box} mt-0.5`} checked={reval} disabled={running} onChange={(e) => setReval(e.target.checked)} />
                <span><b>Match Vyapar&apos;s stock value.</b> Quantities always match. Stock is valued first in, first out, as Vyapar does it, so values already agree for most items; a small value-only correction on the rest makes closing stock {inr(p.items.stockValue)}, as in Vyapar. Off: stock keeps the value the history gives.</span></label>
            </div>
          </Card>

          <Card>
            <CardHeader title="3. Where it goes" />
            <div className="grid gap-3 p-4 text-sm">
              <label className="flex items-center gap-2"><input type="radio" name="target" className={box} checked={target === 'new'} disabled={running} onChange={() => setTarget('new')} />Create a new business from this backup (recommended)</label>
              {target === 'new' && (
                <div className="grid gap-3 pl-6 md:grid-cols-2">
                  <Field label="Business name" htmlFor="newName"><Input id="newName" value={name} disabled={running} onChange={(e) => setName(e.target.value)} /></Field>
                  <Field label="State of your business" htmlFor="newState" hint="Decides CGST/SGST or IGST on new bills. GSTIN and address are set in Settings → Business afterwards.">
                    <Select id="newState" value={stateCode} disabled={running} onChange={(e) => setStateCode(e.target.value)}>
                      <option value="">Choose…</option>
                      {GST_STATES.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
                    </Select>
                  </Field>
                </div>
              )}
              <label className="flex items-center gap-2"><input type="radio" name="target" className={box} checked={target === 'existing'} disabled={running || choices.length === 0} onChange={() => setTarget('existing')} />Use an empty business I already have{choices.length === 0 && ' (none is empty)'}</label>
              {target === 'existing' && choices.length > 0 && (
                <div className="pl-6">
                  <Select aria-label="Business" value={existingId} disabled={running} onChange={(e) => setExistingId(e.target.value)}>
                    {choices.map((b) => <option key={b.id} value={b.id}>{b.name}{b.tag}</option>)}
                  </Select>
                </div>
              )}
            </div>
          </Card>

          <Card>
            <CardHeader title="4. Import" />
            <div className="grid gap-4 p-4">
              <div className="rounded-lg border border-warning p-3 text-sm text-warning">
                This writes your whole Vyapar history into a <b>new or empty</b> business. It cannot be merged with data that is already in a business, and importing a second backup into the same business is refused. Check the result below before you start entering bills.
              </div>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" className={box} checked={confirmed} disabled={running} onChange={(e) => setConfirmed(e.target.checked)} />I understand this imports into a new or empty business and cannot be merged with existing data.</label>

              {(running || stage === 'failed' || stage === 'done') && business && (
                <div className="grid gap-2 text-sm" role="status">
                  <div className="h-2 w-full overflow-hidden rounded-full bg-canvas" aria-hidden>
                    <div className="h-full bg-brand transition-all" style={{ width: `${stage === 'done' ? 100 : progress?.percent ?? 0}%` }} />
                  </div>
                  <p>
                    {stage === 'done' ? 'Finished.' : stage === 'finishing' ? 'Checking against the backup…' : stage === 'failed' ? 'Stopped.' : `${progress?.label ?? 'Starting'}${progress && progress.total > 1 ? `: ${progress.done.toLocaleString('en-IN')} of ${progress.total.toLocaleString('en-IN')}` : ''}`}
                    {' '}{progress && stage !== 'done' && `(${progress.percent}%)`}
                  </p>
                  {stage === 'failed' && business.created && <p className="text-muted">The new business &quot;{business.name}&quot; was created but you are still in your current business. It becomes active when the import finishes.</p>}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <FormError message={error} />
                {stage === 'failed' && business
                  ? <Button type="button" onClick={() => drive(business.id, business.name, business.created)}>Resume</Button>
                  : <Button type="button" onClick={begin} disabled={!canBegin}>{running ? 'Importing…' : 'Import everything'}</Button>}
              </div>
            </div>
          </Card>
        </>
      )}

      {stage === 'done' && finish.report && (
        <>
          <Card>
            <p className="p-4 text-sm" role="status">
              {finish.switched ? <>You are now in <b>{finish.businessName}</b>, the business just imported.</> : <>The import went into <b>{finish.businessName}</b>.</>}{' '}
              The same check is always available at <Link href="/settings/vyapar-import/check" className="underline">Check the import</Link>.
            </p>
          </Card>
          <ReconcileReport report={finish.report} />
        </>
      )}
    </div>
  )
}
