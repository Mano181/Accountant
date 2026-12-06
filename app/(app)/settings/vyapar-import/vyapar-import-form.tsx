'use client'

import { useState, useTransition } from 'react'
import { importVyaparAction, previewVyaparAction, type ImportResult, type PreviewState } from './actions'
import { Badge, Button, Card, CardHeader, Field, FormError, Input, Select, Table, Td, Th } from '@/components/ui'

interface Account { id: string; name: string; type: string; openingBalance: string }
interface NewAccount { name: string; type: 'CASH' | 'BANK'; amount: string }

const box = 'h-4 w-4 accent-brand'
const inr = (s: string) => `₹${Number(s).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export function VyaparImportForm({ accounts, defaultDate }: { accounts: Account[]; defaultDate: string }) {
  const [pending, start] = useTransition()
  const [source, setSource] = useState<'backup' | 'reports'>('backup')
  const [backupFile, setBackupFile] = useState<File | null>(null)
  const [partyFile, setPartyFile] = useState<File | null>(null)
  const [stockFile, setStockFile] = useState<File | null>(null)
  const [cutOver, setCutOver] = useState(defaultDate)
  const [preview, setPreview] = useState<PreviewState>({ status: 'idle' })
  const [skipP, setSkipP] = useState<Set<number>>(new Set())
  const [skipI, setSkipI] = useState<Set<number>>(new Set())
  const [skipZeroP, setSkipZeroP] = useState(false)
  const [skipZeroI, setSkipZeroI] = useState(false)
  const [mode, setMode] = useState<'skip' | 'update'>('skip')
  const [amounts, setAmounts] = useState<Record<string, string>>({})
  const [extra, setExtra] = useState<NewAccount[]>([])
  const [stockValue, setStockValue] = useState('')
  const [result, setResult] = useState<ImportResult>({ status: 'idle' })

  const files = () => {
    const fd = new FormData()
    if (source === 'backup') {
      if (backupFile) fd.set('backupFile', backupFile)
    } else {
      if (partyFile) fd.set('partyFile', partyFile)
      if (stockFile) fd.set('stockFile', stockFile)
    }
    return fd
  }

  function readFiles() {
    setResult({ status: 'idle' })
    start(async () => {
      const p = await previewVyaparAction({ status: 'idle' }, files())
      setPreview(p)
      setSkipP(new Set((p.parties ?? []).filter((x) => x.defaultSkip).map((x) => x.row)))
      setSkipI(new Set((p.items ?? []).filter((x) => x.defaultSkip).map((x) => x.row)))
    })
  }

  function confirm() {
    const fd = files()
    fd.set('cutOver', cutOver)
    fd.set('existingMode', mode)
    fd.set('skipParties', JSON.stringify([...skipP]))
    fd.set('skipItems', JSON.stringify([...skipI]))
    fd.set('skipZeroParties', skipZeroP ? '1' : '0')
    fd.set('skipZeroItems', skipZeroI ? '1' : '0')
    fd.set('vyaparStockValue', stockValue)
    fd.set('accounts', JSON.stringify([
      ...accounts.map((a) => ({ id: a.id, amount: amounts[a.id] ?? '' })),
      ...extra.map((a) => ({ name: a.name, type: a.type, amount: a.amount })),
    ]))
    start(async () => setResult(await importVyaparAction({ status: 'idle' }, fd)))
  }

  const toggle = (set: Set<number>, row: number, fn: (s: Set<number>) => void) => {
    const n = new Set(set)
    if (n.has(row)) n.delete(row); else n.add(row)
    fn(n)
  }

  const pt = preview.partyTotals, st = preview.stockTotals, bk = preview.backup
  const noFile = source === 'backup' ? !backupFile : !partyFile && !stockFile
  const hasPreview = preview.status === 'preview'

  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader title="1. Cut-over date and files" description="The day you stop using Vyapar and start here." />
        <div className="grid gap-4 p-4 md:grid-cols-3">
          <Field label="Cut-over date" htmlFor="cutOver" hint="Balances are as of this date. Enter bills dated on or after it; do not re-enter older ones.">
            <Input id="cutOver" type="date" value={cutOver} onChange={(e) => setCutOver(e.target.value)} />
          </Field>
          <Field label="What to upload" htmlFor="source">
            <Select id="source" value={source} onChange={(e) => setSource(e.target.value as 'backup' | 'reports')}>
              <option value="backup">Vyapar backup (recommended)</option>
              <option value="reports">Two reports (Excel)</option>
            </Select>
          </Field>
          {source === 'backup' ? (
            <Field label="Vyapar backup file (.vyb)" htmlFor="backupFile" hint="Up to 10 MB. Carries phones, GSTIN, prices, GST rates and stock cost, so the two reports are not needed.">
              <input id="backupFile" type="file" accept=".vyb,.vyp" onChange={(e) => setBackupFile(e.target.files?.[0] ?? null)} className="block w-full text-sm" />
            </Field>
          ) : (
            <>
              <Field label="Party report (All Party Report)" htmlFor="partyFile">
                <input id="partyFile" type="file" accept=".xls,.xlsx,.csv" onChange={(e) => setPartyFile(e.target.files?.[0] ?? null)} className="block w-full text-sm" />
              </Field>
              <Field label="Stock report (Stock Detail Report)" htmlFor="stockFile">
                <input id="stockFile" type="file" accept=".xls,.xlsx,.csv" onChange={(e) => setStockFile(e.target.files?.[0] ?? null)} className="block w-full text-sm" />
              </Field>
            </>
          )}
        </div>
        <div className="flex items-center justify-between gap-3 border-t border-line p-4">
          <FormError message={preview.status === 'error' ? preview.message : undefined} />
          <Button type="button" onClick={readFiles} disabled={pending || noFile}>{pending && !hasPreview ? 'Reading…' : 'Read the files'}</Button>
        </div>
      </Card>

      {hasPreview && (
        <>
          <Card>
            <CardHeader title="2. Check what was read" description="Untick any row you do not want. Nothing is saved yet." />
            <div className="grid gap-3 p-4 text-sm">
              {bk && (
                <div className="grid gap-1 rounded-lg border border-line p-3">
                  <p><b>{bk.firmName || 'Vyapar backup'}</b>{bk.rangeFrom && bk.rangeTo && <>, transactions from {bk.rangeFrom} to {bk.rangeTo}</>}.</p>
                  <p>Customers {bk.customers}, suppliers {bk.suppliers}, both {bk.both}. Stock value in Vyapar {inr(bk.vyaparStockValue)}{bk.itemsNoCost > 0 && `; ${bk.itemsNoCost} item(s) have stock but no cost`}.</p>
                  {bk.daysOld != null && bk.daysOld > 0 && (
                    <p className="text-warning">This backup is {bk.daysOld} day{bk.daysOld === 1 ? '' : 's'} old (last change {bk.modifiedOn}). Take a fresh backup on the day you switch.</p>
                  )}
                  {bk.loans.length > 0 && (
                    <p className="text-muted">Loans are not imported; add them in Loans: {bk.loans.map((l) => `${l.name} (${inr(l.opening)} opening)`).join(', ')}.</p>
                  )}
                </div>
              )}
              {pt && <p>Parties: <b>{pt.count}</b> read. Receivable <b>{inr(pt.receivable)}</b>, payable <b>{inr(pt.payable)}</b>.{pt.declaredReceivable != null && ` The file says receivable ${inr(pt.declaredReceivable)}.`}</p>}
              {st && <p>Items: <b>{st.count}</b> read, total stock <b>{st.qty}</b> ({st.zeroCount} at zero, {st.negativeCount} negative).{st.declaredQty != null && ` The file says ${st.declaredQty}.`}{st.value == null && ' These reports have no cost, so stock will be valued at 0 until you add costs.'}</p>}
              {(preview.warnings ?? []).map((w) => <p key={w} className="text-warning">{w}</p>)}
              {(preview.skipped ?? []).length > 0 && (
                <details><summary className="cursor-pointer">{preview.skipped!.length} row(s) could not be read</summary>
                  <ul className="mt-1 list-disc pl-5 text-muted">{preview.skipped!.map((s) => <li key={`${s.row}-${s.name}`}>Row {s.row} {s.name}: {s.reason}</li>)}</ul>
                </details>
              )}
              <div className="flex flex-wrap items-center gap-4">
                <label className="flex items-center gap-2"><input type="checkbox" className={box} checked={skipZeroP} onChange={(e) => setSkipZeroP(e.target.checked)} />Skip parties with no balance</label>
                <label className="flex items-center gap-2"><input type="checkbox" className={box} checked={skipZeroI} onChange={(e) => setSkipZeroI(e.target.checked)} />Skip items with no stock</label>
                <label className="flex items-center gap-2">If a party or item already exists
                  <Select value={mode} onChange={(e) => setMode(e.target.value as 'skip' | 'update')} className="w-auto">
                    <option value="skip">leave it as it is</option>
                    <option value="update">update its opening balance / stock</option>
                  </Select>
                </label>
              </div>
            </div>
            {(preview.parties ?? []).length > 0 && (
              <div className="max-h-96 overflow-y-auto border-t border-line">
                <Table>
                  <thead><tr><Th>Import</Th><Th>Party</Th><Th>Type</Th><Th numeric>Opening balance</Th><Th>Status</Th></tr></thead>
                  <tbody>
                    {preview.parties!.map((p) => (
                      <tr key={p.row}>
                        <Td><input type="checkbox" className={box} aria-label={`Import ${p.name}`} checked={!skipP.has(p.row)} disabled={p.duplicate} onChange={() => toggle(skipP, p.row, setSkipP)} /></Td>
                        <Td>{p.name}{p.warnings.map((w) => <span key={w} className="block text-xs text-warning">{w}</span>)}</Td>
                        <Td>{p.type === 'SUPPLIER' ? 'Supplier' : 'Customer'}</Td>
                        <Td numeric>{p.direction === 'NONE' ? '—' : `${inr(p.amount)} ${p.direction === 'RECEIVABLE' ? 'Receivable' : 'Payable'}`}</Td>
                        <Td>{p.conflict ? <Badge>Existing party is the other type</Badge> : p.existing ? <Badge>Already here</Badge> : 'New'}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </div>
            )}
            {(preview.items ?? []).length > 0 && (
              <div className="max-h-96 overflow-y-auto border-t border-line">
                <Table>
                  <thead><tr><Th>Import</Th><Th>Item</Th><Th>Category</Th><Th>Unit</Th><Th numeric>Stock</Th><Th numeric>Cost</Th><Th>Status</Th></tr></thead>
                  <tbody>
                    {preview.items!.map((i) => (
                      <tr key={i.row}>
                        <Td><input type="checkbox" className={box} aria-label={`Import ${i.name}`} checked={!skipI.has(i.row)} disabled={i.duplicate} onChange={() => toggle(skipI, i.row, setSkipI)} /></Td>
                        <Td>{i.name}{i.warnings.map((w) => <span key={w} className="block text-xs text-warning">{w}</span>)}</Td>
                        <Td>{i.category || '—'}</Td>
                        <Td>{i.unit}</Td>
                        <Td numeric>{i.fileQty}</Td>
                        <Td numeric>{i.cost ? inr(i.cost) : '—'}</Td>
                        <Td>{i.existing ? <Badge>Already here</Badge> : 'New'}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </div>
            )}
          </Card>

          <Card>
            <CardHeader title="3. Cash and bank balances" description="As of the cut-over date. Leave a box empty to keep that account unchanged." />
            <div className="grid gap-3 p-4">
              {bk && (
                <p className="text-sm text-muted">
                  The backup shows opening balances from the start of Vyapar&apos;s financial year, not today&apos;s: cash {inr(bk.cashOpening)}{bk.banks.map((b) => `, ${b.name} ${inr(b.opening)}`).join('')}. Type today&apos;s balances from Vyapar&apos;s Cash and Bank screens.
                </p>
              )}
              {accounts.map((a) => (
                <Field key={a.id} label={`${a.name} (${a.type === 'CASH' ? 'cash' : 'bank'}, now ${inr(a.openingBalance)} opening)`} htmlFor={`acc-${a.id}`}>
                  <Input id={`acc-${a.id}`} inputMode="decimal" value={amounts[a.id] ?? ''} onChange={(e) => setAmounts({ ...amounts, [a.id]: e.target.value })} />
                </Field>
              ))}
              {extra.map((a, i) => (
                <div key={i} className="grid gap-2 md:grid-cols-3">
                  <Input placeholder="New account name" value={a.name} onChange={(e) => setExtra(extra.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                  <Select value={a.type} onChange={(e) => setExtra(extra.map((x, j) => (j === i ? { ...x, type: e.target.value as 'CASH' | 'BANK' } : x)))}>
                    <option value="BANK">Bank / UPI</option><option value="CASH">Cash</option>
                  </Select>
                  <Input placeholder="Balance" inputMode="decimal" value={a.amount} onChange={(e) => setExtra(extra.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} />
                </div>
              ))}
              <div><Button type="button" variant="secondary" onClick={() => setExtra([...extra, { name: '', type: 'BANK', amount: '' }])}>Add account</Button></div>
              {!bk && <Field label="Total stock value shown in Vyapar (optional)" htmlFor="sv" hint="Used only for the cut-over check below.">
                <Input id="sv" inputMode="decimal" value={stockValue} onChange={(e) => setStockValue(e.target.value)} />
              </Field>}
            </div>
          </Card>

          <Card>
            <CardHeader title="4. Import" description="Saves parties, items and balances. Running it again with the same files will not create duplicates." />
            <div className="flex items-center justify-between gap-3 p-4">
              <FormError message={result.status === 'error' ? result.message : undefined} />
              {result.status === 'done' && (
                <p role="status" className="text-sm">
                  Done. Parties: {result.parties!.created} new, {result.parties!.updated} updated. Items: {result.items!.created} new, {result.items!.updated} updated. Accounts: {result.accounts!.created} new, {result.accounts!.updated} set. See the check below.
                </p>
              )}
              <Button type="button" onClick={confirm} disabled={pending}>{pending ? 'Importing…' : 'Import now'}</Button>
            </div>
          </Card>
        </>
      )}
    </div>
  )
}
