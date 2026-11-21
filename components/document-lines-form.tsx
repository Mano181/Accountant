'use client'

import { useState, useActionState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { idleState, type ActionState } from '@/lib/action-result'
import { GST_STATES, GST_RATES, UNITS } from '@/lib/states'
import { stateLabel } from '@/lib/states'
import { computeInvoice, isInterState, formatINR } from '@/lib/gst'
import { Button, Field, Input, Select, Textarea, Card, CardHeader, FormError } from './ui'
import { ItemSearchInput, type CatalogItem } from './item-search-input'

export type DocumentKind = 'estimate' | 'credit-note' | 'debit-note'

interface ItemOption {
  id: string
  name: string
  hsnCode: string
  unit: string
  salePrice: string
  gstRatePct: string
}

interface PartyOption {
  id: string
  name: string
  stateCode: string | null
}

export interface DocumentDefaultValues {
  partyId: string
  placeOfSupplyState: string
  date: string
  isGst: boolean
  reason?: string
  validUntil?: string
  notes?: string
  lines: Omit<LineRow, 'key'>[]
}

interface DocumentLinesFormProps {
  kind: DocumentKind
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>
  parties: PartyOption[]
  items: ItemOption[]
  businessStateCode: string
  today: string
  defaultValues?: DocumentDefaultValues
}

interface LineRow {
  key: number
  itemId: string
  description: string
  hsnCode: string
  qty: string
  unit: string
  rate: string
  discountPct: string
  gstRatePct: string
}

let nextKey = 1

function blankRow(): LineRow {
  return {
    key: nextKey++,
    itemId: '',
    description: '',
    hsnCode: '',
    qty: '1',
    unit: 'PCS',
    rate: '',
    discountPct: '0',
    gstRatePct: '18',
  }
}

const KIND_LABELS: Record<DocumentKind, { partyLabel: string; dateLabel: string; extraLabel: string; submitLabel: string; saveLabel: string }> = {
  estimate: { partyLabel: 'Customer', dateLabel: 'Estimate date', extraLabel: 'Valid until', submitLabel: 'Create estimate', saveLabel: 'Save estimate' },
  'credit-note': { partyLabel: 'Customer', dateLabel: 'Credit note date', extraLabel: 'Reason', submitLabel: 'Create credit note', saveLabel: 'Save credit note' },
  'debit-note': { partyLabel: 'Supplier', dateLabel: 'Debit note date', extraLabel: 'Reason', submitLabel: 'Create debit note', saveLabel: 'Save debit note' },
}

export function DocumentLinesForm({ kind, action, parties, items, businessStateCode, today, defaultValues }: DocumentLinesFormProps) {
  const [state, formAction, pending] = useActionState(action, idleState)
  const errors = state.status === 'error' ? state.fieldErrors : undefined

  const [partyId, setPartyId] = useState(defaultValues?.partyId ?? '')
  const [placeOfSupply, setPlaceOfSupply] = useState(defaultValues?.placeOfSupplyState ?? businessStateCode)
  const [lines, setLines] = useState<LineRow[]>(
    defaultValues?.lines.map((l) => ({ ...l, key: nextKey++ })) ?? [blankRow()]
  )
  const [isGst, setIsGst] = useState(defaultValues?.isGst ?? true)

  const interState = isInterState(businessStateCode, placeOfSupply)
  const hasDiscount = kind === 'estimate'
  const labels = KIND_LABELS[kind]

  const filledLines = lines.filter((l) => l.description.trim() !== '' && l.rate !== '')
  const totals = computeInvoice(
    filledLines.map((l) => ({
      qty: Number(l.qty) || 0,
      rate: Number(l.rate) || 0,
      discountPct: hasDiscount ? Number(l.discountPct) || 0 : 0,
      gstRatePct: isGst ? Number(l.gstRatePct) || 0 : 0,
    })),
    interState,
  )

  function updateLine(key: number, patch: Partial<LineRow>) {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  }

  function removeLine(key: number) {
    setLines((prev) => prev.filter((l) => l.key !== key))
  }

  const catalogItems: CatalogItem[] = items.map((i) => ({
    id: i.id,
    name: i.name,
    hsnCode: i.hsnCode,
    unit: i.unit,
    price: i.salePrice,
    gstRatePct: i.gstRatePct,
    stockQty: '0',
  }))

  function pickItem(lineKey: number, item: CatalogItem) {
    updateLine(lineKey, {
      itemId: item.id,
      description: item.name,
      hsnCode: item.hsnCode,
      unit: item.unit,
      rate: item.price,
      gstRatePct: item.gstRatePct,
    })
  }

  function handlePartyChange(id: string) {
    setPartyId(id)
    const party = parties.find((p) => p.id === id)
    setPlaceOfSupply(party?.stateCode ?? businessStateCode)
  }

  const submittableLines = filledLines.map((l) => ({
    itemId: l.itemId || undefined,
    description: l.description,
    hsnCode: l.hsnCode || undefined,
    qty: Number(l.qty),
    unit: l.unit,
    rate: Number(l.rate),
    ...(hasDiscount ? { discountPct: Number(l.discountPct) } : {}),
    gstRatePct: Number(l.gstRatePct),
  }))

  const taxHint = interState ? 'Different state — IGST applies.' : 'Same state — CGST + SGST apply.'

  return (
    <form action={formAction} className="grid gap-5">
      {errors?.lines && <FormError message={errors.lines} />}
      <FormError message={state.status === 'error' && !errors ? state.message : undefined} />

      <input type="hidden" name="lines" value={JSON.stringify(submittableLines)} />
      <input type="hidden" name="isGst" value={isGst ? 'true' : 'false'} />

      <Card className="p-5">
        <div className="grid gap-4">
          <Field label={labels.partyLabel} htmlFor="partyId" error={errors?.partyId} required>
            <Select
              id="partyId"
              name="partyId"
              value={partyId}
              onChange={(e) => handlePartyChange(e.target.value)}
              required
            >
              <option value="" disabled>Select a {labels.partyLabel.toLowerCase()}</option>
              {parties.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </Select>
          </Field>

          <Field label="Place of supply" htmlFor="placeOfSupplyState" error={errors?.placeOfSupplyState} hint={taxHint}>
            <Select
              id="placeOfSupplyState"
              name="placeOfSupplyState"
              value={placeOfSupply}
              onChange={(e) => setPlaceOfSupply(e.target.value)}
            >
              {GST_STATES.map((s) => (
                <option key={s.code} value={s.code}>{s.code} - {s.name}</option>
              ))}
            </Select>
          </Field>

          <div className="grid grid-cols-2 gap-4">
            <Field label={labels.dateLabel} htmlFor="date" error={errors?.date} required>
              <Input id="date" name="date" type="date" defaultValue={defaultValues?.date ?? today} required />
            </Field>
            {kind === 'estimate' ? (
              <Field label="Valid until" htmlFor="validUntil" error={errors?.validUntil} hint="Optional.">
                <Input id="validUntil" name="validUntil" type="date" defaultValue={defaultValues?.validUntil ?? ''} />
              </Field>
            ) : (
              <Field label="Reason" htmlFor="reason" error={errors?.reason} hint="Optional.">
                <Input id="reason" name="reason" type="text" placeholder="Return reason" defaultValue={defaultValues?.reason ?? ''} />
              </Field>
            )}
          </div>

          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={isGst}
              onChange={(e) => setIsGst(e.target.checked)}
              className="accent-brand"
            />
            <span className="font-medium">GST document</span>
            <span className="text-muted">
              {isGst ? `Tax shown as ${interState ? 'IGST' : 'CGST + SGST'} for ${stateLabel(placeOfSupply)}.` : 'No GST.'}
            </span>
          </label>
        </div>
      </Card>

      <Card>
        <CardHeader title="Items" />
        <div className="overflow-x-auto">
          {/* Column headers */}
          <div className={`flex items-center gap-2 border-b border-line bg-canvas px-3 py-1.5 text-xs font-medium text-muted ${hasDiscount ? 'min-w-[720px]' : 'min-w-[640px]'}`}>
            <span className="min-w-[200px] flex-1">Description</span>
            <span className="w-16 text-center">Qty</span>
            <span className="w-20 text-center">Unit</span>
            <span className="w-24 text-center">Rate</span>
            {hasDiscount && <span className="w-16 text-center">Disc%</span>}
            <span className="w-20 text-center">GST%</span>
            <span className="w-20 text-center">HSN</span>
            <span className="w-24 text-right">Amount</span>
            <span className="w-8" />
          </div>

          {/* Rows */}
          {lines.map((line) => {
            const lineIdx = filledLines.findIndex((fl) => fl.key === line.key)
            const lineTotals = lineIdx >= 0 ? totals.lines[lineIdx] : null

            return (
              <div key={line.key} className={`flex items-start gap-2 border-b border-line px-3 py-1.5 last:border-b-0 ${hasDiscount ? 'min-w-[720px]' : 'min-w-[640px]'}`}>
                <div className="min-w-[200px] flex-1">
                  <ItemSearchInput
                    items={catalogItems}
                    description={line.description}
                    itemId={line.itemId}
                    onDescriptionChange={(desc) => updateLine(line.key, { description: desc })}
                    onItemPick={(item) => pickItem(line.key, item)}
                    onItemClear={() => updateLine(line.key, { itemId: '' })}
                    placeholder="Search items or type description…"
                  />
                </div>
                <Input
                  className="!w-16 shrink-0 text-center"
                  type="number"
                  step="0.001"
                  min="0"
                  value={line.qty}
                  onChange={(e) => updateLine(line.key, { qty: e.target.value })}
                />
                <Select
                  className="!w-20 shrink-0"
                  value={line.unit}
                  onChange={(e) => updateLine(line.key, { unit: e.target.value })}
                >
                  {UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
                </Select>
                <Input
                  className="!w-24 shrink-0 text-right"
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="Rate"
                  value={line.rate}
                  onChange={(e) => updateLine(line.key, { rate: e.target.value })}
                />
                {hasDiscount && (
                  <Input
                    className="!w-16 shrink-0 text-center"
                    type="number"
                    step="0.01"
                    min="0"
                    max="100"
                    value={line.discountPct}
                    onChange={(e) => updateLine(line.key, { discountPct: e.target.value })}
                  />
                )}
                <Select
                  className="!w-20 shrink-0"
                  value={line.gstRatePct}
                  disabled={!isGst}
                  onChange={(e) => updateLine(line.key, { gstRatePct: e.target.value })}
                >
                  {GST_RATES.map((r) => <option key={r} value={String(r)}>{r}%</option>)}
                </Select>
                <Input
                  className="!w-20 shrink-0"
                  maxLength={10}
                  value={line.hsnCode}
                  onChange={(e) => updateLine(line.key, { hsnCode: e.target.value })}
                />
                <span className="w-24 shrink-0 text-right text-sm money self-center">
                  {lineTotals ? `₹${formatINR(lineTotals.lineTotal)}` : '—'}
                </span>
                {lines.length > 1 ? (
                  <button
                    type="button"
                    className="w-8 shrink-0 flex items-center justify-center text-muted hover:text-danger self-center"
                    onClick={() => removeLine(line.key)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                ) : (
                  <span className="w-8 shrink-0" />
                )}
              </div>
            )
          })}

          {/* Add row — below items */}
          <div className="px-3 py-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setLines((p) => [...p, blankRow()])}>
              <Plus className="h-4 w-4" /> Add row
            </Button>
          </div>
        </div>
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="p-4">
          <Field label="Notes" htmlFor="notes" hint="Optional internal notes.">
            <Textarea id="notes" name="notes" placeholder="Notes…" defaultValue={defaultValues?.notes ?? ''} />
          </Field>
        </Card>

        <Card className="p-4">
          <h3 className="mb-3 text-sm font-semibold">Totals</h3>
          <div className="grid gap-1 text-sm">
            <div className="flex justify-between">
              <span className="text-muted">Taxable value</span>
              <span>₹{formatINR(totals.subTotal)}</span>
            </div>
            {hasDiscount && totals.discountAmt.greaterThan(0) && (
              <div className="flex justify-between">
                <span className="text-muted">Discount</span>
                <span>−₹{formatINR(totals.discountAmt)}</span>
              </div>
            )}
            {isGst && (
              interState ? (
                <div className="flex justify-between">
                  <span className="text-muted">IGST</span>
                  <span>₹{formatINR(totals.igstAmt)}</span>
                </div>
              ) : (
                <>
                  <div className="flex justify-between">
                    <span className="text-muted">CGST</span>
                    <span>₹{formatINR(totals.cgstAmt)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted">SGST</span>
                    <span>₹{formatINR(totals.sgstAmt)}</span>
                  </div>
                </>
              )
            )}
            <div className="flex justify-between border-t border-line pt-1 font-semibold text-base">
              <span>Total</span>
              <span>₹{formatINR(totals.total)}</span>
            </div>
          </div>
          <Button type="submit" className="mt-4 w-full" disabled={pending || filledLines.length === 0}>
            {pending ? 'Saving…' : defaultValues ? labels.saveLabel : labels.submitLabel}
          </Button>
          {filledLines.length === 0 && (
            <p className="mt-1 text-xs text-muted text-center">Add a description and rate to at least one row.</p>
          )}
        </Card>
      </div>
    </form>
  )
}
