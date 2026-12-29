'use client'

import { switchUnit, unitsFor } from '@/lib/units'
import { useState, useActionState, useEffect } from 'react'
import { useFormGuard } from '@/components/use-form-guard'
import { Plus, Trash2 } from 'lucide-react'
import { idleState, type ActionState } from '@/lib/action-result'
import { GST_RATES } from '@/lib/states'
import { computeInvoice, isInterState, formatINR, formatRupees } from '@/lib/gst'
import { Button, Field, Input, Select, Textarea, Card, CardHeader, FormError, HelpHint } from './ui'
import { PartyPicker, type PickerParty } from './party-picker'
import { BarcodeScanner } from './barcode-scanner'
import { ItemSearchInput, type CatalogItem } from './item-search-input'
import { SplitSaveButton } from './split-save-button'
import { PaymentNow } from './payment-now'
import { DraftBanner, useFormDraft } from './draft-recovery'
import { handleLineEntryKey, LineEntryHint } from './line-entry'

interface ItemOption {
  id: string
  name: string
  barcode?: string
  hsnCode: string
  unit: string
  packUnit?: string
  packSize?: string
  packPrice?: string
  purchasePrice: string
  gstRatePct: string
  stockQty: string
}

interface SupplierOption {
  id: string
  name: string
  stateCode: string | null
}

export interface PurchaseDefaultValues {
  partyId: string
  billNo: string
  date: string
  dueDate: string
  notes: string
  reverseCharge?: boolean
  lines: Omit<LineRow, 'key'>[]
}

interface PurchaseFormProps {
  /** The purchase order this bill is received against; the order's progress follows the bill. */
  purchaseOrderId?: string
  /** Create screens only: split save button, "Paid now" and draft recovery. */
  splitSave?: boolean
  /** Show "Save & new" among the save choices. */
  saveAndNew?: boolean
  businessId: string
  /** Money accounts, for "Paid now" (account picker appears when there is more than one). */
  accounts?: { id: string; name: string }[]
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>
  suppliers: SupplierOption[]
  items: ItemOption[]
  businessStateCode: string
  today: string
  defaultValues?: PurchaseDefaultValues
  /** Starts a blank purchase from this supplier (`?party=`). */
  initialPartyId?: string
}

interface LineRow {
  key: number
  itemId: string
  description: string
  hsnCode: string
  qty: string
  unit: string
  rate: string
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
    gstRatePct: '18',
  }
}

export function PurchaseForm({ purchaseOrderId, splitSave, saveAndNew, businessId, accounts, action, suppliers, items, businessStateCode, today, defaultValues, initialPartyId }: PurchaseFormProps) {
  const [state, formAction, pending] = useActionState(action, idleState)
  const formRef = useFormGuard()
  const errors = state.status === 'error' ? state.fieldErrors : undefined

  const [supplierId, setSupplierId] = useState(defaultValues?.partyId ?? initialPartyId ?? '')
  const [reverseCharge, setReverseCharge] = useState(defaultValues?.reverseCharge ?? false)
  const [pickedSupplier, setPickedSupplier] = useState<PickerParty | undefined>()
  const [lines, setLines] = useState<LineRow[]>(
    defaultValues?.lines.map((l) => ({ ...l, key: nextKey++ })) ?? [blankRow()]
  )

  const [createdItems, setCreatedItems] = useState<CatalogItem[]>([])
  const catalogItems: CatalogItem[] = [...items.map((i) => ({
    id: i.id,
    name: i.name,
    hsnCode: i.hsnCode,
    unit: i.unit,
    packUnit: i.packUnit,
    packSize: i.packSize,
    price: i.purchasePrice,
    gstRatePct: i.gstRatePct,
    stockQty: i.stockQty,
    barcode: i.barcode ?? '',
  })), ...createdItems]

  // Barcode scanning: add the scanned item, or bump its quantity if it is already on the bill
  const [scanning, setScanning] = useState(false)
  const [scanMsg, setScanMsg] = useState('')
  function addScanned(code: string) {
    setScanning(false)
    const it = catalogItems.find((i) => i.barcode && i.barcode === code)
    if (!it) { setScanMsg(`No item has barcode ${code}.`); return }
    setScanMsg(`Added ${it.name}.`)
    setLines((prev) => {
      const same = prev.findIndex((l) => l.itemId === it.id)
      if (same >= 0) {
        return prev.map((l, i) => (i === same ? { ...l, qty: String((parseFloat(l.qty) || 0) + 1) } : l))
      }
      const blank = prev.findIndex((l) => l.description.trim() === '' && l.rate === '')
      const base = blank >= 0 ? prev[blank] : blankRow()
      const row = { ...base, itemId: it.id, description: it.name, hsnCode: it.hsnCode, unit: it.unit, rate: it.price, gstRatePct: it.gstRatePct, qty: '1' }
      return blank >= 0 ? prev.map((l, i) => (i === blank ? row : l)) : [...prev, row]
    })
  }

  const supplier = suppliers.find((s) => s.id === supplierId) ?? (pickedSupplier?.id === supplierId ? pickedSupplier : undefined)
  const interState = supplier
    ? isInterState(businessStateCode, supplier.stateCode ?? businessStateCode)
    : false

  const taxHint = supplierId
    ? interState
      ? 'Supplier is in another state — IGST applies.'
      : 'Same state as your business — CGST + SGST apply.'
    : undefined

  const filledLines = lines.filter((l) => l.description.trim() !== '' && l.rate !== '')
  const totals = computeInvoice(
    filledLines.map((l) => ({
      qty: Number(l.qty) || 0,
      rate: Number(l.rate) || 0,
      discountPct: 0,
      gstRatePct: Number(l.gstRatePct) || 0,
    })),
    interState,
  )

  function updateLine(key: number, patch: Partial<LineRow>) {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  }

  function removeLine(key: number) {
    setLines((prev) => prev.filter((l) => l.key !== key))
  }

  function addLine() {
    setLines((prev) => [...prev, blankRow()])
  }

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

  const submittableLines = filledLines.map((l) => ({
    itemId: l.itemId || undefined,
    description: l.description,
    hsnCode: l.hsnCode || undefined,
    qty: Number(l.qty),
    unit: l.unit,
    rate: Number(l.rate),
    gstRatePct: Number(l.gstRatePct),
  }))

  // Draft recovery (new, blank bills only): autosave to localStorage, offer to restore on reopen
  type PurchaseDraft = {
    supplierId: string; reverseCharge: boolean; billNo: string; date: string; dueDate: string
    notes: string; lines: Omit<LineRow, 'key'>[]
  }
  const fieldValue = (name: string) => (formRef.current?.elements.namedItem(name) as HTMLInputElement | null)?.value ?? ''
  const draft = useFormDraft<PurchaseDraft>({
    storageKey: `draft:${businessId}:purchase`,
    enabled: Boolean(splitSave) && !defaultValues,
    formRef,
    collect: () => ({
      supplierId, reverseCharge,
      billNo: fieldValue('billNo'), date: fieldValue('date'), dueDate: fieldValue('dueDate'), notes: fieldValue('notes'),
      lines: lines.map((l) => Object.fromEntries(Object.entries(l).filter(([k]) => k !== 'key')) as Omit<LineRow, 'key'>),
    }),
    isEmpty: (v) => !v.supplierId && !v.billNo && v.lines.every((l) => l.description.trim() === '' && l.rate === ''),
    deps: [supplierId, reverseCharge, lines],
  })
  useEffect(() => { if (state.status === 'error') draft.resave() }, [state]) // eslint-disable-line react-hooks/exhaustive-deps
  function restoreDraft() {
    const v = draft.pending
    if (!v) return
    setSupplierId(v.supplierId)
    setReverseCharge(v.reverseCharge)
    setLines(v.lines.length ? v.lines.map((l) => ({ ...l, key: nextKey++ })) : [blankRow()])
    for (const [name, value] of [['billNo', v.billNo], ['date', v.date], ['dueDate', v.dueDate], ['notes', v.notes]] as const) {
      const el = formRef.current?.elements.namedItem(name) as HTMLInputElement | null
      if (el && value) el.value = value
    }
    draft.restored()
  }

  return (
    <form ref={formRef} action={formAction} data-status={state.status} className="grid gap-5">
      {draft.pending && <DraftBanner onRestore={restoreDraft} onDiscard={draft.discard} />}
      {purchaseOrderId && <input type="hidden" name="purchaseOrderId" value={purchaseOrderId} />}
      {errors?.lines && <FormError message={errors.lines} />}
      <FormError message={state.status === 'error' && !errors ? state.message : undefined} />

      <input type="hidden" name="lines" value={JSON.stringify(submittableLines)} />
      <input type="hidden" name="reverseCharge" value={reverseCharge ? 'true' : 'false'} />

      {/* Details card */}
      <Card className="p-5">
        <div className="grid gap-4">
          <Field label="Supplier" htmlFor="partyId" error={errors?.partyId} required hint={taxHint}>
            <PartyPicker
              id="partyId"
              parties={suppliers}
              value={supplierId}
              onChange={(id, picked) => { setSupplierId(id); setPickedSupplier(picked) }}
              kind="SUPPLIER"
              required
            />
          </Field>

          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={reverseCharge}
              onChange={(e) => setReverseCharge(e.target.checked)}
              className="mt-0.5 accent-brand"
            />
            <span>
              <span className="font-medium">Reverse charge</span>
              <HelpHint text="Tick this when the law makes you, the buyer, pay the GST on this bill (for example some purchases from unregistered suppliers). You pay it in cash and then claim it as input credit. Ask your CA if unsure." />
              <span className="block text-muted">I pay the tax on this bill, not the supplier.</span>
            </span>
          </label>

          <Field label="Supplier bill number" htmlFor="billNo" error={errors?.billNo} required>
            <Input
              id="billNo"
              name="billNo"
              maxLength={50}
              defaultValue={defaultValues?.billNo ?? ''}
              required
            />
          </Field>

          <div className="grid grid-cols-2 gap-4">
            <Field label="Bill date" htmlFor="date" error={errors?.date} required>
              <Input
                id="date"
                name="date"
                type="date"
                defaultValue={defaultValues?.date ?? today}
                required
              />
            </Field>
            <Field label="Due date" htmlFor="dueDate" error={errors?.dueDate} hint="Optional.">
              <Input id="dueDate" name="dueDate" type="date" defaultValue={defaultValues?.dueDate ?? ''} />
            </Field>
          </div>
        </div>
      </Card>

      {/* Items card */}
      <Card>
        <CardHeader
          title="Items bought"
          description="Stock goes up by these quantities, and the rate becomes the item's cost."
          action={
            <Button type="button" variant="secondary" size="sm" onClick={() => { setScanMsg(''); setScanning(true) }}>
              Scan barcode
            </Button>
          }
        />
        {scanMsg && <p className="px-4 py-1 text-xs text-muted" role="status">{scanMsg}</p>}
        {scanning && <BarcodeScanner onScan={addScanned} onClose={() => setScanning(false)} />}
        <div className="overflow-x-auto" onKeyDown={(e) => handleLineEntryKey(e, { lines, addLine, copyRow })}>
          {/* Column headers */}
          <div className="hidden items-center gap-2 border-b border-line bg-canvas px-3 py-1.5 text-xs font-medium text-muted md:flex min-w-[640px]">
            <span className="min-w-[200px] flex-1">Description</span>
            <span className="w-16 text-center">Qty</span>
            <span className="w-24 text-center">Unit</span>
            <span className="w-24 text-center">Rate</span>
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
              <div key={line.key} data-line-row={line.key} className="flex flex-wrap items-start gap-x-2 gap-y-2 border-b border-line px-3 py-3 last:border-b-0 md:flex-nowrap md:py-1.5 md:min-w-[640px]">
                <div className="min-w-0 basis-full md:min-w-[200px] md:flex-1 md:basis-auto">
                  <ItemSearchInput
                    items={catalogItems}
                    description={line.description}
                    itemId={line.itemId}
                    onDescriptionChange={(desc) => updateLine(line.key, { description: desc })}
                    onItemPick={(item) => pickItem(line.key, item)}
                    onItemClear={() => updateLine(line.key, { itemId: '' })}
                    newItemPrice="purchase"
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
                <label className="flex w-[31%] flex-col gap-0.5 md:contents"><span className="text-xs text-muted md:hidden">GST</span><Select
                  className="!w-full shrink-0 md:!w-24"
                  value={line.gstRatePct}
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
            <Button type="button" variant="ghost" size="sm" onClick={addLine}>
              <Plus className="h-4 w-4" /> Add row
            </Button>
          </div>
          <LineEntryHint />
        </div>
      </Card>

      {/* Notes + Totals */}
      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="p-4">
          <Field label="Notes" htmlFor="notes" hint="Printed at the bottom of the invoice.">
            <Textarea
              id="notes"
              name="notes"
              placeholder="Terms, delivery details…"
              defaultValue={defaultValues?.notes ?? ''}
            />
          </Field>
        </Card>

        <Card className="p-4">
          <h3 className="mb-3 text-sm font-semibold">Totals</h3>
          <div className="grid gap-1 text-sm">
            <div className="flex justify-between">
              <span className="text-muted">Taxable value</span>
              <span>₹{formatINR(totals.subTotal)}</span>
            </div>
            {interState ? (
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
            )}
            {!totals.roundOff.isZero() && (
              <div className="flex justify-between">
                <span className="text-muted">Round off<HelpHint text="Rounds the total to the nearest rupee. The small difference is shown here so the books still add up." /></span>
                <span>{formatRupees(totals.roundOff)}</span>
              </div>
            )}
            <div className="flex justify-between border-t border-line pt-1 font-semibold text-base">
              <span>Total payable</span>
              <span>₹{formatINR(totals.total)}</span>
            </div>
          </div>

          {splitSave && (
            <PaymentNow kind="paid" total={totals.total.toFixed(2)} accounts={accounts} error={errors?.paidAmount ?? errors?.splits} />
          )}
          {splitSave ? (
            <SplitSaveButton
              storageKey="split-save:purchase"
              options={saveAndNew ? ['new'] : []}
              pending={pending}
              disabled={filledLines.length === 0}
              saveLabel="Save purchase"
            />
          ) : (
            <Button type="submit" className="mt-4 w-full" disabled={pending || filledLines.length === 0}>
              {pending ? 'Saving…' : 'Save purchase'}
            </Button>
          )}
          {filledLines.length === 0 && (
            <p className="mt-1 text-xs text-muted text-center">
              Add a description and rate to at least one row.
            </p>
          )}
        </Card>
      </div>
    </form>
  )
}
