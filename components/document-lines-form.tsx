'use client'

import { switchUnit, unitsFor } from '@/lib/units'
import { useState, useActionState } from 'react'
import { useFormGuard } from '@/components/use-form-guard'
import { Plus, Trash2 } from 'lucide-react'
import { idleState, type ActionState } from '@/lib/action-result'
import { GST_STATES, GST_RATES } from '@/lib/states'
import { stateLabel } from '@/lib/states'
import { computeInvoice, isInterState, formatINR } from '@/lib/gst'
import { Button, Field, Input, Select, Textarea, Card, CardHeader, FormError, HelpHint } from './ui'
import { PartyPicker, type PickerParty } from './party-picker'
import { ItemSearchInput, type CatalogItem } from './item-search-input'
import { SplitSaveButton } from './split-save-button'
import { handleLineEntryKey, LineEntryHint } from './line-entry'

export type DocumentKind = 'estimate' | 'proforma' | 'credit-note' | 'debit-note' | 'sale-order' | 'purchase-order'

interface ItemOption {
  id: string
  name: string
  hsnCode: string
  unit: string
  packUnit?: string
  packSize?: string
  packPrice?: string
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
  expectedDate?: string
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
  /** Create screens with a "Save & new" choice (estimates). */
  splitSave?: boolean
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
  proforma: { partyLabel: 'Customer', dateLabel: 'Proforma date', extraLabel: 'Valid until', submitLabel: 'Create proforma', saveLabel: 'Save proforma' },
  'credit-note': { partyLabel: 'Customer', dateLabel: 'Credit note date', extraLabel: 'Reason', submitLabel: 'Create credit note', saveLabel: 'Save credit note' },
  'debit-note': { partyLabel: 'Supplier', dateLabel: 'Debit note date', extraLabel: 'Reason', submitLabel: 'Create debit note', saveLabel: 'Save debit note' },
  'sale-order': { partyLabel: 'Customer', dateLabel: 'Order date', extraLabel: 'Expected by', submitLabel: 'Create order', saveLabel: 'Save order' },
  'purchase-order': { partyLabel: 'Supplier', dateLabel: 'Order date', extraLabel: 'Expected by', submitLabel: 'Create order', saveLabel: 'Save order' },
}

export function DocumentLinesForm({ kind, action, parties, items, businessStateCode, today, defaultValues, splitSave }: DocumentLinesFormProps) {
  const [state, formAction, pending] = useActionState(action, idleState)
  const formRef = useFormGuard()
  const errors = state.status === 'error' ? state.fieldErrors : undefined

  const [partyId, setPartyId] = useState(defaultValues?.partyId ?? '')
  const [placeOfSupply, setPlaceOfSupply] = useState(defaultValues?.placeOfSupplyState ?? businessStateCode)
  const [lines, setLines] = useState<LineRow[]>(
    defaultValues?.lines.map((l) => ({ ...l, key: nextKey++ })) ?? [blankRow()]
  )
  const [isGst, setIsGst] = useState(defaultValues?.isGst ?? true)

  const interState = isInterState(businessStateCode, placeOfSupply)
  const isQuote = kind === 'estimate' || kind === 'proforma'
  const hasDiscount = isQuote || kind === 'sale-order'
  const isPurchaseOrder = kind === 'purchase-order'
  const isOrder = kind === 'sale-order' || isPurchaseOrder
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

  const [createdItems, setCreatedItems] = useState<CatalogItem[]>([])
  const catalogItems: CatalogItem[] = [...items.map((i) => ({
    id: i.id,
    name: i.name,
    hsnCode: i.hsnCode,
    unit: i.unit,
    packUnit: i.packUnit,
    packSize: i.packSize,
    packPrice: i.packPrice,
    price: i.salePrice,
    gstRatePct: i.gstRatePct,
    stockQty: '0',
  })), ...createdItems]

  function copyRow(from: LineRow, toKey: number) {
    setLines((prev) => prev.map((l) => (l.key === toKey ? { ...from, key: l.key } : l)))
  }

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

  function handlePartyChange(id: string, picked?: PickerParty) {
    setPartyId(id)
    const party = parties.find((p) => p.id === id) ?? picked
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
    <form ref={formRef} action={formAction} data-status={state.status} className="grid gap-5">
      {errors?.lines && <FormError message={errors.lines} />}
      <FormError message={state.status === 'error' && !errors ? state.message : undefined} />

      <input type="hidden" name="lines" value={JSON.stringify(submittableLines)} />
 {kind === 'proforma' && <input type="hidden" name="kind" value="PROFORMA" />}
      <input type="hidden" name="isGst" value={isGst || isPurchaseOrder ? 'true' : 'false'} />

      <Card className="p-5">
        <div className="grid gap-4">
          <Field label={labels.partyLabel} htmlFor="partyId" error={errors?.partyId} required>
            <PartyPicker
              id="partyId"
              parties={parties}
              value={partyId}
              onChange={handlePartyChange}
              kind={kind === 'debit-note' || isPurchaseOrder ? 'SUPPLIER' : 'CUSTOMER'}
              required
            />
          </Field>

          {isPurchaseOrder ? (
            <input type="hidden" name="placeOfSupplyState" value={placeOfSupply} />
          ) : (
            <Field label={<>Place of supply<HelpHint text="The state where the goods are delivered or the service is used. If it differs from your state, IGST applies instead of CGST + SGST." /></>} htmlFor="placeOfSupplyState" error={errors?.placeOfSupplyState} hint={taxHint}>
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
          )}

          <div className="grid grid-cols-2 gap-4">
            <Field label={labels.dateLabel} htmlFor="date" error={errors?.date} required>
              <Input id="date" name="date" type="date" defaultValue={defaultValues?.date ?? today} required />
            </Field>
            {isOrder ? (
              <Field label="Expected by" htmlFor="expectedDate" error={errors?.expectedDate} hint="Optional.">
                <Input id="expectedDate" name="expectedDate" type="date" defaultValue={defaultValues?.expectedDate ?? ''} />
              </Field>
            ) : isQuote ? (
              <Field label="Valid until" htmlFor="validUntil" error={errors?.validUntil} hint="Optional.">
                <Input id="validUntil" name="validUntil" type="date" defaultValue={defaultValues?.validUntil ?? ''} />
              </Field>
            ) : (
              <Field label="Reason" htmlFor="reason" error={errors?.reason} hint="Optional.">
                <Input id="reason" name="reason" type="text" placeholder="Return reason" defaultValue={defaultValues?.reason ?? ''} />
              </Field>
            )}
          </div>

          {!isPurchaseOrder && <label className="flex items-center gap-2 text-sm">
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
          </label>}
        </div>
      </Card>

      <Card>
        <CardHeader title="Items" />
        <div className="overflow-x-auto" onKeyDown={(e) => handleLineEntryKey(e, { lines, addLine: () => setLines((p) => [...p, blankRow()]), copyRow })}>
          {/* Column headers */}
          <div className={`hidden items-center gap-2 border-b border-line bg-canvas px-3 py-1.5 text-xs font-medium text-muted md:flex ${hasDiscount ? 'min-w-[720px]' : 'min-w-[640px]'}`}>
            <span className="min-w-[200px] flex-1">Description</span>
            <span className="w-16 text-center">Qty</span>
            <span className="w-24 text-center">Unit</span>
            <span className="w-24 text-center">Rate</span>
            {hasDiscount && <span className="w-16 text-center">Disc%</span>}
            <span className="w-24 text-center">GST%</span>
            <span className="w-20 text-center">HSN</span>
            <span className="w-24 text-right">Amount</span>
            <span className="w-8" />
          </div>

          {/* Rows */}
          {lines.map((line) => {
            const lineIdx = filledLines.findIndex((fl) => fl.key === line.key)
            const lineTotals = lineIdx >= 0 ? totals.lines[lineIdx] : null

            return (
              <div key={line.key} data-line-row={line.key} className={`flex flex-wrap items-start gap-x-2 gap-y-2 border-b border-line px-3 py-3 last:border-b-0 md:flex-nowrap md:py-1.5 ${hasDiscount ? 'md:min-w-[720px]' : 'md:min-w-[640px]'}`}>
                <div className="min-w-0 basis-full md:min-w-[200px] md:flex-1 md:basis-auto">
                  <ItemSearchInput
                    items={catalogItems}
                    description={line.description}
                    itemId={line.itemId}
                    onDescriptionChange={(desc) => updateLine(line.key, { description: desc })}
                    onItemPick={(item) => pickItem(line.key, item)}
                    onItemClear={() => updateLine(line.key, { itemId: '' })}
                    onItemCreated={(it) => setCreatedItems((c) => [...c, it])}
                    placeholder="Search items or type description…"
                  />
                </div>
                <label className="flex w-[29%] flex-col gap-0.5 md:contents"><span className="text-xs text-muted md:hidden">Qty</span><Input
                  data-line-field="qty"
                  className="!w-full shrink-0 text-center md:!w-16"
                  type="number"
                  step="0.001"
                  min="0"
                  value={line.qty}
                  onChange={(e) => updateLine(line.key, { qty: e.target.value })}
                /></label>
                <label className="flex w-[31%] flex-col gap-0.5 md:contents"><span className="text-xs text-muted md:hidden">Unit</span><Select
                  className="!w-full shrink-0 md:!w-24"
                  value={line.unit}
                  onChange={(e) => updateLine(line.key, switchUnit(catalogItems.find((i) => i.id === line.itemId), line, e.target.value))}
                >
                  {unitsFor(catalogItems.find((i) => i.id === line.itemId), line.unit).map((u) => <option key={u} value={u}>{u}</option>)}
                </Select></label>
                <label className="flex w-[32%] flex-col gap-0.5 md:contents"><span className="text-xs text-muted md:hidden">Rate</span><Input
                  data-line-field="rate"
                  className="!w-full shrink-0 text-right md:!w-24"
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="Rate"
                  value={line.rate}
                  onChange={(e) => updateLine(line.key, { rate: e.target.value })}
                /></label>
                {hasDiscount && (
                  <label className="flex w-[29%] flex-col gap-0.5 md:contents"><span className="text-xs text-muted md:hidden">Disc %</span><Input
                    className="!w-full shrink-0 text-center md:!w-16"
                    type="number"
                    step="0.01"
                    min="0"
                    max="100"
                    value={line.discountPct}
                    onChange={(e) => updateLine(line.key, { discountPct: e.target.value })}
                  /></label>
                )}
                <label className="flex w-[31%] flex-col gap-0.5 md:contents"><span className="text-xs text-muted md:hidden">GST</span><Select
                  className="!w-full shrink-0 md:!w-24"
                  value={line.gstRatePct}
                  disabled={!isGst}
                  onChange={(e) => updateLine(line.key, { gstRatePct: e.target.value })}
                >
                  {GST_RATES.map((r) => <option key={r} value={String(r)}>{r}%</option>)}
                </Select></label>
                <label className="flex w-[32%] flex-col gap-0.5 md:contents"><span className="text-xs text-muted md:hidden">HSN</span><Input
                  className="!w-full shrink-0 md:!w-20"
                  maxLength={10}
                  value={line.hsnCode}
                  onChange={(e) => updateLine(line.key, { hsnCode: e.target.value })}
                /></label>
                <div className="flex basis-full items-center justify-between md:contents">
                  <span className="text-sm money md:w-24 md:shrink-0 md:self-center md:text-right">
                    <span className="mr-1 text-xs text-muted md:hidden">Amount</span>
                    {lineTotals ? `₹${formatINR(lineTotals.lineTotal)}` : '—'}
                  </span>
                  {lines.length > 1 ? (
                    <button
                      type="button"
                      aria-label="Remove this row"
                      className="flex h-11 w-11 shrink-0 items-center justify-center text-muted hover:text-danger md:h-auto md:w-8 md:self-center"
                      onClick={() => removeLine(line.key)}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden />
                    </button>
                  ) : (
                    <span className="hidden w-8 shrink-0 md:block" />
                  )}
                </div>
              </div>
            )
          })}

          {/* Add row — below items */}
          <div className="px-3 py-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setLines((p) => [...p, blankRow()])}>
              <Plus className="h-4 w-4" /> Add row
            </Button>
          </div>
          <LineEntryHint />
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
          {splitSave ? (
            <SplitSaveButton
              storageKey={`split-save:${kind}`}
              options={['new']}
              pending={pending}
              disabled={filledLines.length === 0}
              saveLabel={labels.submitLabel}
            />
          ) : (
            <Button type="submit" className="mt-4 w-full" disabled={pending || filledLines.length === 0}>
              {pending ? 'Saving…' : defaultValues ? labels.saveLabel : labels.submitLabel}
            </Button>
          )}
          {filledLines.length === 0 && (
            <p className="mt-1 text-xs text-muted text-center">Add a description and rate to at least one row.</p>
          )}
        </Card>
      </div>
    </form>
  )
}
