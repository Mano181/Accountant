'use client'

import { useState, useActionState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { idleState, type ActionState } from '@/lib/action-result'
import { GST_RATES, UNITS } from '@/lib/states'
import { computeInvoice, isInterState, formatINR } from '@/lib/gst'
import { Button, Field, Input, Select, Textarea, Card, CardHeader, FormError } from './ui'
import { ItemSearchInput, type CatalogItem } from './item-search-input'

interface ItemOption {
  id: string
  name: string
  hsnCode: string
  unit: string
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
  lines: Omit<LineRow, 'key'>[]
}

interface PurchaseFormProps {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>
  suppliers: SupplierOption[]
  items: ItemOption[]
  businessStateCode: string
  today: string
  defaultValues?: PurchaseDefaultValues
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

export function PurchaseForm({ action, suppliers, items, businessStateCode, today, defaultValues }: PurchaseFormProps) {
  const [state, formAction, pending] = useActionState(action, idleState)
  const errors = state.status === 'error' ? state.fieldErrors : undefined

  const [supplierId, setSupplierId] = useState(defaultValues?.partyId ?? '')
  const [lines, setLines] = useState<LineRow[]>(
    defaultValues?.lines.map((l) => ({ ...l, key: nextKey++ })) ?? [blankRow()]
  )

  const catalogItems: CatalogItem[] = items.map((i) => ({
    id: i.id,
    name: i.name,
    hsnCode: i.hsnCode,
    unit: i.unit,
    price: i.purchasePrice,
    gstRatePct: i.gstRatePct,
    stockQty: i.stockQty,
  }))

  const supplier = suppliers.find((s) => s.id === supplierId)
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

  return (
    <form action={formAction} className="grid gap-5">
      {errors?.lines && <FormError message={errors.lines} />}
      <FormError message={state.status === 'error' && !errors ? state.message : undefined} />

      <input type="hidden" name="lines" value={JSON.stringify(submittableLines)} />

      {/* Details card */}
      <Card className="p-5">
        <div className="grid gap-4">
          <Field label="Supplier" htmlFor="partyId" error={errors?.partyId} required hint={taxHint}>
            <Select
              id="partyId"
              name="partyId"
              value={supplierId}
              onChange={(e) => setSupplierId(e.target.value)}
              required
            >
              <option value="" disabled>Select a supplier</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </Select>
          </Field>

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
        />
        <div className="overflow-x-auto">
          {/* Column headers */}
          <div className="flex items-center gap-2 border-b border-line bg-canvas px-3 py-1.5 text-xs font-medium text-muted min-w-[640px]">
            <span className="min-w-[200px] flex-1">Description</span>
            <span className="w-16 text-center">Qty</span>
            <span className="w-20 text-center">Unit</span>
            <span className="w-24 text-center">Rate</span>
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
              <div key={line.key} className="flex items-start gap-2 border-b border-line px-3 py-1.5 min-w-[640px] last:border-b-0">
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
                <Select
                  className="!w-20 shrink-0"
                  value={line.gstRatePct}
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
            <Button type="button" variant="ghost" size="sm" onClick={addLine}>
              <Plus className="h-4 w-4" /> Add row
            </Button>
          </div>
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
                <span className="text-muted">Round off</span>
                <span>₹{formatINR(totals.roundOff)}</span>
              </div>
            )}
            <div className="flex justify-between border-t border-line pt-1 font-semibold text-base">
              <span>Total payable</span>
              <span>₹{formatINR(totals.total)}</span>
            </div>
          </div>

          <Button
            type="submit"
            className="mt-4 w-full"
            disabled={pending || filledLines.length === 0}
          >
            {pending ? 'Saving…' : 'Save purchase'}
          </Button>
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
