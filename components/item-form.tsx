'use client'

import { useActionState } from 'react'
import { idleState, type ActionState } from '@/lib/action-result'
import { GST_RATES, UNITS } from '@/lib/states'
import { Button, Field, Input, Select, FormError, HelpHint } from './ui'

interface ItemFormProps {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>
  submitLabel: string
  showOpeningStock?: boolean
  /** Staff don't see or edit cost prices. */
  hideCost?: boolean
  /** Categories already in use, offered as suggestions. */
  categories?: string[]
  defaults?: {
    name?: string
    hsnCode?: string
    barcode?: string
    unit?: string
    salePrice?: string
    wholesalePrice?: string
    category?: string
    purchasePrice?: string
    gstRatePct?: string
    openingStock?: string
    lowStockAt?: string
  }
}

export function ItemForm({ action, submitLabel, showOpeningStock, hideCost, categories, defaults }: ItemFormProps) {
  const [state, formAction, pending] = useActionState(action, idleState)
  const errors = state.status === 'error' ? state.fieldErrors : undefined

  return (
    <form action={formAction} className="grid gap-4">
      <FormError
        message={state.status === 'error' && !errors ? state.message : undefined}
      />

      <Field label="Item name" htmlFor="name" error={errors?.name} required>
        <Input
          id="name"
          name="name"
          maxLength={150}
          placeholder="Ceiling fan 1200mm"
          defaultValue={defaults?.name ?? ''}
          autoFocus={!defaults}
          required
        />
      </Field>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field
          label={<>HSN / SAC<HelpHint text="HSN is the product's tax classification code and SAC is the same for services. Your CA needs it on GST invoices; 4 to 8 digits." /></>}
          htmlFor="hsnCode"
          error={errors?.hsnCode}
          hint="4–8 digits."
        >
          <Input
            id="hsnCode"
            name="hsnCode"
            maxLength={8}
            inputMode="numeric"
            placeholder="8414"
            defaultValue={defaults?.hsnCode ?? ''}
          />
        </Field>

        <Field label="Unit" htmlFor="unit" error={errors?.unit}>
          <Select id="unit" name="unit" defaultValue={defaults?.unit ?? 'PCS'}>
            {UNITS.map((u) => (
              <option key={u} value={u}>{u}</option>
            ))}
          </Select>
        </Field>

        <Field label="GST rate" htmlFor="gstRatePct" error={errors?.gstRatePct}>
          <Select
            id="gstRatePct"
            name="gstRatePct"
            defaultValue={defaults?.gstRatePct ?? '18'}
          >
            {GST_RATES.map((r) => (
              <option key={r} value={String(r)}>{r}%</option>
            ))}
          </Select>
        </Field>
      </div>

      <Field label="Barcode / SKU" htmlFor="barcode" error={errors?.barcode} hint="Optional. Used for POS lookup." className="sm:max-w-xs">
        <Input
          id="barcode"
          name="barcode"
          maxLength={50}
          placeholder="8901234567890"
          defaultValue={defaults?.barcode ?? ''}
        />
      </Field>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Sale price" htmlFor="salePrice" error={errors?.salePrice} required>
          <Input
            id="salePrice"
            name="salePrice"
            type="number"
            step="0.01"
            min="0"
            defaultValue={defaults?.salePrice ?? ''}
            required
          />
        </Field>

        {!hideCost && (
          <Field
            label="Purchase price"
            htmlFor="purchasePrice"
            error={errors?.purchasePrice}
            hint="Optional, for your own margin reference."
          >
            <Input
              id="purchasePrice"
              name="purchasePrice"
              type="number"
              step="0.01"
              min="0"
              defaultValue={defaults?.purchasePrice ?? ''}
            />
          </Field>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field
          label="Wholesale price"
          htmlFor="wholesalePrice"
          error={errors?.wholesalePrice}
          hint="Optional. Used instead of the sale price for customers set to the wholesale price level."
        >
          <Input
            id="wholesalePrice"
            name="wholesalePrice"
            type="number"
            step="0.01"
            min="0"
            defaultValue={defaults?.wholesalePrice ?? ''}
          />
        </Field>

        <Field label="Category" htmlFor="category" error={errors?.category} hint="Optional, for example Fans or Lighting.">
          <Input
            id="category"
            name="category"
            maxLength={60}
            list="item-categories"
            defaultValue={defaults?.category ?? ''}
          />
          <datalist id="item-categories">
            {(categories ?? []).map((c) => <option key={c} value={c} />)}
          </datalist>
        </Field>
      </div>

      {showOpeningStock && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            label="Opening stock"
            htmlFor="openingStock"
            error={errors?.openingStock}
            hint="How many you have on hand right now."
          >
            <Input
              id="openingStock"
              name="openingStock"
              type="number"
              step="0.001"
              min="0"
              defaultValue={defaults?.openingStock ?? '0'}
            />
          </Field>

          <Field
            label="Low stock alert at"
            htmlFor="lowStockAt"
            error={errors?.lowStockAt}
            hint="Flagged on the dashboard below this level."
          >
            <Input
              id="lowStockAt"
              name="lowStockAt"
              type="number"
              step="0.001"
              min="0"
              defaultValue={defaults?.lowStockAt ?? ''}
            />
          </Field>
        </div>
      )}

      {!showOpeningStock && (
        <Field
          label="Low stock alert at"
          htmlFor="lowStockAt"
          error={errors?.lowStockAt}
          hint="Flagged on the dashboard below this level."
          className="sm:max-w-xs"
        >
          <Input
            id="lowStockAt"
            name="lowStockAt"
            type="number"
            step="0.001"
            min="0"
            defaultValue={defaults?.lowStockAt ?? ''}
          />
        </Field>
      )}

      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending ? `${submitLabel}…` : submitLabel}
        </Button>
      </div>
    </form>
  )
}
