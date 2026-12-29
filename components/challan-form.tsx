'use client'

import { useState, useActionState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { useFormGuard } from '@/components/use-form-guard'
import { idleState, type ActionState } from '@/lib/action-result'
import { unitsFor } from '@/lib/units'
import { Button, Field, Input, Select, Textarea, Card, CardHeader, FormError } from './ui'
import { PartyPicker } from './party-picker'
import { ItemSearchInput, type CatalogItem } from './item-search-input'
import { SplitSaveButton } from './split-save-button'

interface ItemOption { id: string; name: string; hsnCode: string; unit: string; packUnit?: string; packSize?: string; stockQty: string }

interface LineRow { key: number; itemId: string; description: string; hsnCode: string; qty: string; unit: string }

export interface ChallanDefaults {
  partyId: string
  date: string
  vehicleNo: string
  transport: string
  notes: string
  lines: Omit<LineRow, 'key'>[]
}

let nextKey = 1
const blankRow = (): LineRow => ({ key: nextKey++, itemId: '', description: '', hsnCode: '', qty: '1', unit: 'PCS' })

/** A delivery challan: customer, what was sent, vehicle. No rates and no tax. */
export function ChallanForm({ action, parties, items, today, defaultValues }: {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>
  parties: { id: string; name: string; stateCode: string | null }[]
  items: ItemOption[]
  today: string
  defaultValues?: ChallanDefaults
}) {
  const [state, formAction, pending] = useActionState(action, idleState)
  const formRef = useFormGuard()
  const errors = state.status === 'error' ? state.fieldErrors : undefined
  const [partyId, setPartyId] = useState(defaultValues?.partyId ?? '')
  const [lines, setLines] = useState<LineRow[]>(defaultValues?.lines.map((l) => ({ ...l, key: nextKey++ })) ?? [blankRow()])
  const [createdItems, setCreatedItems] = useState<CatalogItem[]>([])

  const catalog: CatalogItem[] = [
    ...items.map((i) => ({ id: i.id, name: i.name, hsnCode: i.hsnCode, unit: i.unit, packUnit: i.packUnit, packSize: i.packSize, price: '0', gstRatePct: '0', stockQty: i.stockQty })),
    ...createdItems,
  ]
  const update = (key: number, patch: Partial<LineRow>) => setLines((p) => p.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  const filled = lines.filter((l) => l.description.trim() !== '' && Number(l.qty) > 0)
  const payload = filled.map((l) => ({ itemId: l.itemId || undefined, description: l.description, hsnCode: l.hsnCode || undefined, qty: Number(l.qty), unit: l.unit }))

  return (
    <form ref={formRef} action={formAction} data-status={state.status} className="grid gap-5">
      {errors?.lines && <FormError message={errors.lines} />}
      <FormError message={state.status === 'error' && !errors ? state.message : undefined} />
      <input type="hidden" name="lines" value={JSON.stringify(payload)} />

      <Card className="p-5">
        <div className="grid gap-4">
          <Field label="Customer" htmlFor="partyId" error={errors?.partyId} required>
            <PartyPicker id="partyId" parties={parties} value={partyId} onChange={(id: string) => setPartyId(id)} kind="CUSTOMER" required />
          </Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Challan date" htmlFor="date" error={errors?.date} required>
              <Input id="date" name="date" type="date" defaultValue={defaultValues?.date ?? today} required />
            </Field>
            <Field label="Vehicle no." htmlFor="vehicleNo" error={errors?.vehicleNo} hint="Optional.">
              <Input id="vehicleNo" name="vehicleNo" maxLength={20} placeholder="TN 01 AB 1234" defaultValue={defaultValues?.vehicleNo ?? ''} />
            </Field>
            <Field label="Transport" htmlFor="transport" error={errors?.transport} hint="Optional: transporter, LR no., driver.">
              <Input id="transport" name="transport" maxLength={120} defaultValue={defaultValues?.transport ?? ''} />
            </Field>
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader title="Items sent" />
        <div>
          {lines.map((line) => (
            <div key={line.key} className="flex flex-wrap items-start gap-x-2 gap-y-2 border-b border-line px-3 py-3 last:border-b-0 md:flex-nowrap md:py-1.5">
              <div className="min-w-0 basis-full md:min-w-[200px] md:flex-1 md:basis-auto">
                <ItemSearchInput
                  items={catalog}
                  description={line.description}
                  itemId={line.itemId}
                  onDescriptionChange={(description) => update(line.key, { description })}
                  onItemPick={(it) => update(line.key, { itemId: it.id, description: it.name, hsnCode: it.hsnCode, unit: it.unit })}
                  onItemClear={() => update(line.key, { itemId: '' })}
                  onItemCreated={(it) => setCreatedItems((c) => [...c, it])}
                  placeholder="Search items or type description…"
                />
              </div>
              <label className="flex w-[40%] flex-col gap-0.5 md:contents">
                <span className="text-xs text-muted md:hidden">Qty</span>
                <Input aria-label="Quantity" className="!w-full shrink-0 text-center md:!w-20" type="number" step="0.001" min="0" value={line.qty} onChange={(e) => update(line.key, { qty: e.target.value })} />
              </label>
              <label className="flex w-[40%] flex-col gap-0.5 md:contents">
                <span className="text-xs text-muted md:hidden">Unit</span>
                <Select aria-label="Unit" className="!w-full shrink-0 md:!w-24" value={line.unit} onChange={(e) => update(line.key, { unit: e.target.value })}>
                  {unitsFor(catalog.find((i) => i.id === line.itemId), line.unit).map((u) => <option key={u} value={u}>{u}</option>)}
                </Select>
              </label>
              {lines.length > 1 ? (
                <button type="button" aria-label="Remove this row" className="flex h-11 w-11 shrink-0 items-center justify-center text-muted hover:text-danger md:h-auto md:w-8 md:self-center" onClick={() => setLines((p) => p.filter((l) => l.key !== line.key))}>
                  <Trash2 className="h-4 w-4" aria-hidden />
                </button>
              ) : <span className="hidden w-8 shrink-0 md:block" />}
            </div>
          ))}
          <div className="px-3 py-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setLines((p) => [...p, blankRow()])}>
              <Plus className="h-4 w-4" /> Add row
            </Button>
          </div>
        </div>
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="p-4">
          <Field label="Notes" htmlFor="notes" hint="Optional. Printed on the challan.">
            <Textarea id="notes" name="notes" placeholder="Notes…" defaultValue={defaultValues?.notes ?? ''} />
          </Field>
        </Card>
        <Card className="p-4">
          <p className="text-sm text-muted">A challan records goods sent. It does not change stock or books until you create an invoice from it.</p>
          {defaultValues ? (
            <Button type="submit" className="mt-4 w-full" disabled={pending || filled.length === 0}>{pending ? 'Saving…' : 'Save challan'}</Button>
          ) : (
            <SplitSaveButton storageKey="split-save:challan" options={['new']} pending={pending} disabled={filled.length === 0} saveLabel="Create challan" />
          )}
          {filled.length === 0 && <p className="mt-1 text-center text-xs text-muted">Add an item with a quantity.</p>}
        </Card>
      </div>
    </form>
  )
}
